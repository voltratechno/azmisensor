// ===== Firebase Configuration =====
const firebaseConfig = {
    apiKey: "AIzaSyDlus-LFTmYvevPO9KMB9iijIGAm3-1PIA",
    authDomain: "azmidatasensor.firebaseapp.com",
    databaseURL: "https://azmidatasensor-default-rtdb.asia-southeast1.firebasedatabase.app",
    projectId: "azmidatasensor",
    storageBucket: "azmidatasensor.firebasestorage.app",
    messagingSenderId: "151496556579",
    appId: "1:151496556579:web:c2a21a3aa921b9b5103196",
    measurementId: "G-SGZJCPW63H"
};

// Initialize Firebase
let db = null;
let firebaseInitialized = false;

try {
    firebase.initializeApp(firebaseConfig);
    db = firebase.database();
    firebaseInitialized = true;
    console.log('✓ Firebase initialized successfully');
} catch (error) {
    console.error('✗ Firebase initialization error:', error);
}

// ===== Global Variables =====
let ws = null;
let mqttClient = null;
let gasChart = null;
let tempChart = null;
let humidityChart = null;
let isConnected = false;
let isMqttConnected = false;
let simulationInterval = null;
let updateInterval = 1000;
let maxDataPoints = 60;  // ⚡ 60 data points untuk 18 detik history (300ms x 60 = 18s)
let gasThreshold = 300;
let flameThreshold = 5;

// Firebase Table variables
let firebaseTableData = [];
let lastFirebaseKey = null;
const maxTableRecords = 10;

// Firebase rate limiting
let lastFirebaseSaveTime = 0;
const FIREBASE_SAVE_INTERVAL = 5000; // 5 detik
let pendingFirebaseData = null;

// Data arrays
let labels = [];
let gasData = [];
let tempData = [];
let humidityData = [];

// Performance optimization variables
let lastUpdateTime = 0;
let isUpdating = false;
let updateQueue = [];
const MIN_UPDATE_INTERVAL = 50; // ⚡ 50ms untuk 300ms update dari firmware

// ⚡ Cache DOM elements untuk performa
let cachedElements = {
    thermometerFill: null,
    flameCard: null,
    statusIndicator: null,
    statusText: null,
    flameStatusText: null
};

// ===== Initialize Dashboard =====
document.addEventListener('DOMContentLoaded', () => {
    // Check if MQTT library is loaded
    if (typeof mqtt === 'undefined') {
        addLog('error', 'MQTT library tidak ter-load! Pastikan koneksi internet aktif.');
        addLog('error', 'CDN: https://unpkg.com/mqtt/dist/mqtt.min.js');
    } else {
        addLog('success', 'MQTT library berhasil di-load');
    }

    // Check Firebase initialization
    updateFirebaseStatus();

    initializeParticles();
    initializeCharts();
    setupEventListeners();
    loadThemePreference();
    updateConnectionStatus(false); // Initialize as disconnected

    // Auto-load Firebase data on startup
    if (firebaseInitialized) {
        setTimeout(() => {
            loadFirebaseData();
        }, 1000); // Delay 1 second to avoid initial load spam
    }

    addLog('info', 'Dashboard berhasil dimuat. Siap digunakan.');
    addLog('info', 'Klik "Hubungkan (MQTT)" untuk mulai menerima data dari ESP32');
});

// ===== Firebase Status Functions =====
function updateFirebaseStatus() {
    const firebaseStatusDot = document.getElementById('firebaseStatusDot');
    const firebaseStatusText = document.getElementById('firebaseStatusText');

    if (!firebaseStatusDot || !firebaseStatusText) {
        console.warn('Firebase status elements not found');
        return;
    }

    if (firebaseInitialized && db) {
        firebaseStatusDot.classList.remove('checking');
        firebaseStatusDot.classList.add('connected');
        firebaseStatusText.textContent = 'Terhubung';
        addLog('success', '✓ Firebase berhasil terhubung');
        addLog('info', '📡 Data sensor akan otomatis tersimpan ke Firebase');
    } else {
        firebaseStatusDot.classList.remove('checking', 'connected');
        firebaseStatusText.textContent = 'Gagal Terhubung';
        addLog('error', '✗ Firebase gagal terhubung');
        addLog('error', 'Periksa konfigurasi Firebase dan koneksi internet');
    }
}

// ===== Particle Background =====
function initializeParticles() {
    const particlesContainer = document.getElementById('particles');
    const particleCount = 50;

    for (let i = 0; i < particleCount; i++) {
        const particle = document.createElement('div');
        particle.className = 'particle';
        particle.style.left = Math.random() * 100 + '%';
        particle.style.animationDelay = Math.random() * 15 + 's';
        particle.style.animationDuration = (15 + Math.random() * 10) + 's';
        particlesContainer.appendChild(particle);
    }
}

// ===== Initialize Charts =====
function initializeCharts() {
    const chartOptions = {
        responsive: true,
        maintainAspectRatio: false,
        animation: {
            duration: 100,  // ⚡ Super cepat untuk 300ms update interval
            easing: 'linear'
        },
        interaction: {
            mode: 'index',
            intersect: false
        },
        plugins: {
            legend: {
                display: false
            },
            tooltip: {
                enabled: true,
                backgroundColor: 'rgba(0, 0, 0, 0.8)',
                titleColor: '#fff',
                bodyColor: '#fff',
                borderColor: 'rgba(255, 255, 255, 0.2)',
                borderWidth: 1,
                padding: 12,
                displayColors: true,
                callbacks: {
                    title: function(context) {
                        return '⏰ ' + context[0].label;
                    },
                    label: function(context) {
                        let label = context.dataset.label || '';
                        if (label) {
                            label += ': ';
                        }
                        if (context.parsed.y !== null) {
                            label += context.parsed.y;
                        }
                        return label;
                    }
                }
            }
        },
        scales: {
            x: {
                grid: {
                    color: 'rgba(128, 128, 128, 0.1)'
                },
                ticks: {
                    color: '#b2b2b2',
                    maxRotation: 0,
                    autoSkip: true,
                    maxTicksLimit: 10
                }
            },
            y: {
                grid: {
                    color: 'rgba(128, 128, 128, 0.1)'
                },
                ticks: {
                    color: '#b2b2b2'
                }
            }
        }
    };

    // Gas Chart
    const gasCtx = document.getElementById('gasChart').getContext('2d');
    gasChart = new Chart(gasCtx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [{
                label: 'Gas (ppm)',
                data: gasData,
                borderColor: '#ff7675',
                backgroundColor: 'rgba(255, 118, 117, 0.1)',
                borderWidth: 3,
                fill: true,
                tension: 0.4,
                pointRadius: 0,
                pointHoverRadius: 6,
                pointBackgroundColor: '#ff7675',
                pointBorderColor: '#fff',
                pointBorderWidth: 2,
                pointHoverBackgroundColor: '#ff7675',
                pointHoverBorderColor: '#fff',
                pointHoverBorderWidth: 3
            }]
        },
        options: chartOptions
    });

    // Temperature Chart
    const tempCtx = document.getElementById('tempChart').getContext('2d');
    tempChart = new Chart(tempCtx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [{
                label: 'Suhu (°C)',
                data: tempData,
                borderColor: '#fdcb6e',
                backgroundColor: 'rgba(253, 203, 110, 0.1)',
                borderWidth: 3,
                fill: true,
                tension: 0.4,
                pointRadius: 0,
                pointHoverRadius: 6,
                pointBackgroundColor: '#fdcb6e',
                pointBorderColor: '#fff',
                pointBorderWidth: 2,
                pointHoverBackgroundColor: '#fdcb6e',
                pointHoverBorderColor: '#fff',
                pointHoverBorderWidth: 3
            }]
        },
        options: chartOptions
    });

    // Humidity Chart
    const humidityCtx = document.getElementById('humidityChart').getContext('2d');
    humidityChart = new Chart(humidityCtx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [{
                label: 'Kelembapan (%)',
                data: humidityData,
                borderColor: '#74b9ff',
                backgroundColor: 'rgba(116, 185, 255, 0.1)',
                borderWidth: 3,
                fill: true,
                tension: 0.4,
                pointRadius: 0,
                pointHoverRadius: 6,
                pointBackgroundColor: '#74b9ff',
                pointBorderColor: '#fff',
                pointBorderWidth: 2,
                pointHoverBackgroundColor: '#74b9ff',
                pointHoverBorderColor: '#fff',
                pointHoverBorderWidth: 3
            }]
        },
        options: {
            ...chartOptions,
            scales: {
                ...chartOptions.scales,
                y: {
                    ...chartOptions.scales.y,
                    min: 0,
                    max: 100
                }
            }
        }
    });
}

// ===== Event Listeners =====
function setupEventListeners() {
    // MQTT Connect button
    document.getElementById('connectMqttBtn').addEventListener('click', connectMQTT);

    // MQTT Disconnect button
    document.getElementById('disconnectMqttBtn').addEventListener('click', disconnectMQTT);

    // Clear log button
    document.getElementById('clearLog').addEventListener('click', clearLog);

    // Alert dismiss button
    document.getElementById('alertDismiss').addEventListener('click', hideAlert);

    // Firebase table toggle button
    const firebaseToggle = document.getElementById('firebaseToggle');
    if (firebaseToggle) {
        firebaseToggle.addEventListener('click', toggleFirebaseTable);
    }

    // Theme toggle button
    document.getElementById('themeToggle').addEventListener('click', toggleTheme);

    // Settings inputs
    document.getElementById('maxDataPoints').addEventListener('change', (e) => {
        maxDataPoints = parseInt(e.target.value);
        trimDataArrays();
        updateCharts();
        addLog('info', `Maksimum data points diubah menjadi ${maxDataPoints}`);
    });

    // Firebase table buttons
    const refreshFirebaseBtn = document.getElementById('refreshFirebaseBtn');
    if (refreshFirebaseBtn) {
        refreshFirebaseBtn.addEventListener('click', loadFirebaseData);
    }

    const clearFirebaseTableBtn = document.getElementById('clearFirebaseTableBtn');
    if (clearFirebaseTableBtn) {
        clearFirebaseTableBtn.addEventListener('click', clearFirebaseTable);
    }

    const loadMoreBtn = document.getElementById('loadMoreBtn');
    if (loadMoreBtn) {
        loadMoreBtn.addEventListener('click', loadMoreFirebaseData);
    }
}

// ===== Theme Toggle =====
function toggleTheme() {
    const body = document.body;
    const isDark = body.classList.contains('dark-mode');

    if (isDark) {
        body.classList.remove('dark-mode');
        body.classList.add('light-mode');
        localStorage.setItem('theme', 'light');
        addLog('info', 'Mode terang diaktifkan');
    } else {
        body.classList.remove('light-mode');
        body.classList.add('dark-mode');
        localStorage.setItem('theme', 'dark');
        addLog('info', 'Mode gelap diaktifkan');
    }

    updateChartsTheme();
}

function loadThemePreference() {
    const savedTheme = localStorage.getItem('theme');
    const body = document.body;

    if (savedTheme === 'light') {
        body.classList.remove('dark-mode');
        body.classList.add('light-mode');
    }

    // Load Firebase table preference
    const firebaseTableVisible = localStorage.getItem('firebaseTableVisible');
    if (firebaseTableVisible === 'true') {
        showFirebaseTable(false);
    }
}

// ===== Firebase Table Toggle =====
function toggleFirebaseTable() {
    const section = document.getElementById('firebaseTableSection');
    const button = document.getElementById('firebaseToggle');

    if (!section || !button) return;

    if (section.classList.contains('hidden')) {
        showFirebaseTable(true);
    } else {
        hideFirebaseTable(true);
    }
}

function showFirebaseTable(saveToStorage = true) {
    const section = document.getElementById('firebaseTableSection');
    const button = document.getElementById('firebaseToggle');

    if (!section || !button) return;

    section.classList.remove('hidden');
    section.classList.add('showing');
    button.classList.add('active');
    button.setAttribute('title', 'Sembunyikan Data Firebase');

    // Load data if not loaded yet
    if (firebaseTableData.length === 0 && firebaseInitialized) {
        setTimeout(() => {
            loadFirebaseData();
        }, 300);
    }

    if (saveToStorage) {
        localStorage.setItem('firebaseTableVisible', 'true');
    }

    addLog('info', 'Data Firebase ditampilkan');
}

function hideFirebaseTable(saveToStorage = true) {
    const section = document.getElementById('firebaseTableSection');
    const button = document.getElementById('firebaseToggle');

    if (!section || !button) return;

    section.classList.add('hidden');
    section.classList.remove('showing');
    button.classList.remove('active');
    button.setAttribute('title', 'Tampilkan Data Firebase');

    if (saveToStorage) {
        localStorage.setItem('firebaseTableVisible', 'false');
    }

    addLog('info', 'Data Firebase disembunyikan');
}

function updateChartsTheme() {
    const isLight = document.body.classList.contains('light-mode');
    const gridColor = isLight ? 'rgba(0, 0, 0, 0.1)' : 'rgba(128, 128, 128, 0.1)';
    const textColor = isLight ? '#636e72' : '#b2b2b2';
    const tooltipBg = isLight ? 'rgba(0, 0, 0, 0.8)' : 'rgba(0, 0, 0, 0.8)';

    [gasChart, tempChart, humidityChart].forEach(chart => {
        if (chart) {
            chart.options.scales.x.grid.color = gridColor;
            chart.options.scales.y.grid.color = gridColor;
            chart.options.scales.x.ticks.color = textColor;
            chart.options.scales.y.ticks.color = textColor;
            chart.options.plugins.tooltip.backgroundColor = tooltipBg;
            chart.update('none');
        }
    });
}

// ===== WebSocket Connection =====
function connectWebSocket() {
    addLog('error', 'URL WebSocket tidak diatur. Gunakan koneksi MQTT sebagai gantinya.');
    addLog('info', '💡 Tips: Gunakan tombol "Hubungkan (MQTT)" untuk koneksi ke ESP32');
}

function disconnectWebSocket() {
    if (ws) {
        ws.close();
        ws = null;
        isConnected = false;
        updateConnectionStatus(false);
        addLog('info', 'Koneksi diputus');
    }
}

function updateConnectionStatus(connected) {
    const statusDot = document.querySelector('.status-dot');
    const statusText = document.querySelector('.status-text');

    if (connected) {
        statusDot.classList.add('connected');
        statusText.textContent = 'Terhubung';
    } else {
        statusDot.classList.remove('connected');
        statusText.textContent = 'Terputus';
    }
}

// ===== MQTT Connection =====
function connectMQTT() {
    const host = document.getElementById('mqttHost').value;
    const port = document.getElementById('mqttPort').value;
    const username = document.getElementById('mqttUsername').value;
    const password = document.getElementById('mqttPassword').value;
    const topic = document.getElementById('mqttTopic').value;
    let clientId = document.getElementById('mqttClientId').value;

    // Add random suffix to client ID to make it unique
    clientId = clientId + Math.random().toString(16).substring(2, 10);

    if (!host) {
        addLog('error', 'MQTT Host tidak boleh kosong');
        return;
    }

    // MQTT connection URL for WebSocket
    // HiveMQ Cloud SSL (port 8884) uses 'wss://'
    const useSSL = port === '8884' || port === 443;
    const protocol = useSSL ? 'wss://' : 'ws://';
    const mqttUrl = `${protocol}${host}:${port}/mqtt`;

    try {
        addLog('info', `========================================`);
        addLog('info', `Menghubungkan ke HiveMQ Cloud...`);
        addLog('info', `Broker: ${host}:${port}`);
        addLog('info', `Protocol: ${protocol.toUpperCase()} (Secure)`);
        addLog('info', `Username: ${username}`);
        addLog('info', `Password: ${password ? '***' + password.slice(-3) : '(empty)'}`);
        addLog('info', `Client ID: ${clientId}`);
        addLog('info', `MQTT URL: ${mqttUrl}`);
        addLog('info', `========================================`);

        const options = {
            clientId: clientId,
            clean: true,
            connectTimeout: 60 * 1000,  // 60 seconds
            reconnectPeriod: 5000,      // Try reconnect every 5 seconds
            keepalive: 60,              // Send keepalive every 60 seconds
            resubscribe: true,          // Auto resubscribe on reconnect
            protocolId: 'MQTT',         // Protocol ID untuk HiveMQ Cloud
            protocolVersion: 4,         // MQTT 3.1.1
            rejectUnauthorized: false   // Untuk HiveMQ Cloud WebSocket SSL
        };

        // Add username/password
        if (username && username.trim() !== '') {
            options.username = username;
            options.password = password;
            addLog('info', 'Autentikasi: Enabled (Username & Password)');
        } else {
            addLog('warning', 'Autentikasi: Disabled (HiveMQ Cloud memerlukan username/password)');
            addLog('error', 'Username dan Password harus diisi untuk HiveMQ Cloud!');
            return;
        }

        console.log('MQTT Options:', options);
        console.log('Connecting to:', mqttUrl);

        mqttClient = mqtt.connect(mqttUrl, options);

        mqttClient.on('connect', () => {
            isMqttConnected = true;
            updateConnectionStatus(true);
            addLog('success', `✓ BERHASIL TERHUBUNG ke HiveMQ Cloud!`);
            addLog('info', `Broker: ${host}:${port}`);

            // Subscribe to topics (sesuai dengan ESP32 firmware yang dioptimasi)
            // Firmware sekarang hanya publish ke azmisensor/status (JSON lengkap)
            const topics = [
                `${topic}/status`  // Subscribe ke topic status saja (JSON lengkap)
            ];

            addLog('info', `📡 Subscribe ke ${topics.length} topic...`);

            topics.forEach((t, index) => {
                mqttClient.subscribe(t, { qos: 0 }, (err) => {
                    if (!err) {
                        addLog('success', `✓ [${index + 1}/${topics.length}] Subscribed: ${t}`);
                    } else {
                        addLog('error', `✗ Gagal subscribe: ${t} - ${err.message}`);
                    }
                });
            });

            addLog('info', '========================================');
            addLog('info', 'Menunggu data dari ESP32...');
            addLog('info', 'Topic: ' + topic + '/status');
            addLog('info', '💡 Pastikan ESP32 aktif dan mengirim data!');
            addLog('info', '========================================');
        });

        mqttClient.on('message', (receivedTopic, message) => {
            try {
                const messageStr = message.toString();

                // ⚡ Firmware sekarang mengirim JSON lengkap ke azmisensor/status
                if (receivedTopic.includes('/status')) {
                    try {
                        const statusData = JSON.parse(messageStr);

                        // Debug: Log raw flame value
                        console.log('MQTT Received - Flame value:', statusData.flame, 'Type:', typeof statusData.flame);
                        console.log('Full MQTT data:', statusData);

                        // Format JSON dari firmware:
                        // {"temp":25.0,"humidity":60,"gas":1200,"flame":0,"gas_alert":1,"flame_alert":0,"system_active":1,"timestamp":12345678}

                        // Konversi ke format dashboard
                        const dashboardData = {
                            gas: statusData.gas || 0,
                            temperature: statusData.temp || 0,
                            humidity: statusData.humidity || 0,
                            flame: parseInt(statusData.flame) || 0,  // Pastikan integer
                            gas_alert: statusData.gas_alert || 0,
                            flame_alert: statusData.flame_alert || 0,
                            system_active: statusData.system_active || 1
                        };

                        console.log('Dashboard data - Flame:', dashboardData.flame, 'Type:', typeof dashboardData.flame);

                        // Update dashboard langsung
                        updateDashboard(dashboardData);

                        // Log dengan info flame
                        if (Math.random() > 0.9) { // Log 10% dari update saja
                            const flameStatus = dashboardData.flame > 0 ? 'ADA API' : 'Tidak Ada Api';
                            addLog('success', `Gas=${dashboardData.gas}, Temp=${dashboardData.temperature.toFixed(1)}°C, Humidity=${dashboardData.humidity.toFixed(1)}%, Flame=${dashboardData.flame} (${flameStatus})`);
                        }

                    } catch (e) {
                        addLog('error', `Gagal parse JSON: ${e.message}`);
                        addLog('info', `Raw: ${messageStr.substring(0, 100)}`);
                    }
                }

            } catch (error) {
                addLog('error', `Gagal memproses pesan: ${error.message}`);
            }
        });

        mqttClient.on('error', (err) => {
            addLog('error', `MQTT Error: ${err.message}`);
            console.error('MQTT Error detail:', err);
        });

        mqttClient.on('offline', () => {
            isMqttConnected = false;
            updateConnectionStatus(false);
            addLog('warning', 'MQTT client offline - akan mencoba reconnect otomatis...');
        });

        mqttClient.on('close', () => {
            if (isMqttConnected) {
                isMqttConnected = false;
                updateConnectionStatus(false);
                addLog('warning', 'Koneksi MQTT ditutup');
            }
        });

        mqttClient.on('reconnect', () => {
            addLog('info', '⏳ Mencoba menghubungkan kembali ke MQTT...');
            isMqttConnected = false;
        });

        mqttClient.on('reconnect', () => {
            addLog('info', 'Mencoba menghubungkan kembali ke MQTT...');
        });

    } catch (error) {
        addLog('error', 'Gagal terhubung ke MQTT: ' + error.message);
    }
}

function disconnectMQTT() {
    if (mqttClient) {
        mqttClient.end();
        mqttClient = null;
        isMqttConnected = false;
        updateConnectionStatus(false);
        addLog('info', 'Koneksi MQTT diputus');
    }
}

// Test publish untuk debugging
function testMqttPublish() {
    if (!mqttClient || !isMqttConnected) {
        addLog('error', 'MQTT tidak terhubung!');
        return;
    }

    const topic = document.getElementById('mqttTopic').value;
    const testData = {
        gas: Math.floor(Math.random() * 400) + 100,
        temperature: parseFloat((Math.random() * 15 + 25).toFixed(1)),
        humidity: parseFloat((Math.random() * 40 + 40).toFixed(1)),
        flame: Math.random() > 0.5 ? 1 : 0,
        timestamp: Math.floor(Date.now() / 1000)
    };

    mqttClient.publish(`${topic}/all`, JSON.stringify(testData), { qos: 0 }, (err) => {
        if (err) {
            addLog('error', `Gagal publish test: ${err.message}`);
        } else {
            addLog('success', `Test publish terkirim: Gas=${testData.gas}ppm, Temp=${testData.temperature}°C, Humidity=${testData.humidity}%`);
        }
    });
}

// Expose function globally for testing
window.testMqttPublish = testMqttPublish;

function publishMQTT(topic, message) {
    if (mqttClient && isMqttConnected) {
        mqttClient.publish(topic, JSON.stringify(message), { qos: 0 }, (err) => {
            if (err) {
                addLog('error', `Gagal publish ke topic ${topic}: ${err.message}`);
            } else {
                addLog('info', `Berhasil publish ke topic: ${topic}`);
            }
        });
    } else {
        addLog('warning', 'Tidak terhubung ke MQTT broker');
    }
}

// ===== Firebase Table Functions =====
function loadFirebaseData() {
    if (!firebaseInitialized || !db) {
        addLog('error', 'Firebase tidak terhubung!');
        return;
    }

    addLog('info', '🔄 Memuat data dari Firebase...');

    // Clear existing data
    firebaseTableData = [];
    lastFirebaseKey = null;

    // Load latest 10 records
    db.ref('sensors/history').limitToLast(maxTableRecords).once('value', (snapshot) => {
        if (snapshot.exists()) {
            const data = snapshot.val();
            firebaseTableData = Object.entries(data)
                .map(([key, value]) => ({
                    key,
                    ...value
                }))
                .sort((a, b) => b.timestamp - a.timestamp); // Sort by newest first

            // Get the oldest key for pagination
            if (firebaseTableData.length > 0) {
                lastFirebaseKey = firebaseTableData[firebaseTableData.length - 1].key;
            }

            renderFirebaseTable();
            addLog('success', `✓ Berhasil memuat ${firebaseTableData.length} data dari Firebase`);
        } else {
            addLog('warning', 'Belum ada data di Firebase');
            renderEmptyTable();
        }
    }).catch((error) => {
        addLog('error', 'Gagal memuat data: ' + error.message);
    });
}

function loadMoreFirebaseData() {
    if (!firebaseInitialized || !db || !lastFirebaseKey) {
        addLog('warning', 'Tidak ada data lebih banyak untuk dimuat');
        return;
    }

    addLog('info', '⏳ Memuat data lebih banyak...');

    // Load older records
    db.ref('sensors/history')
        .orderByKey()
        .endAt(lastFirebaseKey)
        .limitToLast(maxTableRecords + 1)
        .once('value', (snapshot) => {
            if (snapshot.exists()) {
                const data = snapshot.val();
                const newData = Object.entries(data)
                    .map(([key, value]) => ({
                        key,
                        ...value
                    }))
                    .filter(item => item.key !== lastFirebaseKey) // Exclude the last loaded item
                    .sort((a, b) => b.timestamp - a.timestamp);

                if (newData.length > 0) {
                    firebaseTableData = [...firebaseTableData, ...newData];
                    lastFirebaseKey = newData[newData.length - 1].key;
                    renderFirebaseTable();
                    addLog('success', `✓ Berhasil memuat ${newData.length} data tambahan`);
                } else {
                    addLog('info', 'Tidak ada data lebih tersedia');
                }
            }
        }).catch((error) => {
            addLog('error', 'Gagal memuat data: ' + error.message);
        });
}

function renderFirebaseTable() {
    const tbody = document.getElementById('firebaseTableBody');
    const recordCount = document.getElementById('tableRecordCount');

    if (!tbody || !recordCount) return;

    // Update record count
    recordCount.textContent = firebaseTableData.length;

    if (firebaseTableData.length === 0) {
        renderEmptyTable();
        return;
    }

    // Clear existing rows
    tbody.innerHTML = '';

    // Render each row
    firebaseTableData.forEach((row, index) => {
        const tr = document.createElement('tr');
        tr.style.animation = `fadeIn 0.3s ease ${index * 0.02}s both`;

        // Determine status
        const hasAlert = row.gas_alert === 1 || row.flame_alert === 1;
        const statusClass = hasAlert ? 'danger' : (row.gas > gasThreshold * 0.7 ? 'warning' : 'normal');
        const statusText = hasAlert ? 'BAHAYA' : (row.gas > gasThreshold * 0.7 ? 'PERINGATAN' : 'NORMAL');

        // Flame status
        const flameClass = row.flame > 0 ? 'fire-detected' : 'no-fire';
        const flameText = row.flame > 0 ? '🔥 Terdeteksi' : '✓ Aman';

        tr.innerHTML = `
            <td style="font-family: monospace;">${row.time || '-'}</td>
            <td style="font-size: 0.8rem; color: var(--text-secondary);">${row.date || '-'}</td>
            <td><span style="font-weight: 600; color: ${row.gas > gasThreshold ? 'var(--danger-color)' : 'var(--text-primary)'}">${row.gas || 0}</span></td>
            <td>${(row.temperature || 0).toFixed(1)}°C</td>
            <td>${(row.humidity || 0).toFixed(1)}%</td>
            <td><span class="flame-badge ${flameClass}">${flameText}</span></td>
            <td><span class="status-badge ${statusClass}">${statusText}</span></td>
        `;

        tbody.appendChild(tr);
    });
}

function renderEmptyTable() {
    const tbody = document.getElementById('firebaseTableBody');
    const recordCount = document.getElementById('tableRecordCount');

    if (!tbody || !recordCount) return;

    recordCount.textContent = '0';
    tbody.innerHTML = `
        <tr class="empty-row">
            <td colspan="7" style="text-align: center; color: var(--text-secondary); padding: 2rem;">
                <div class="empty-state">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width: 48px; height: 48px; margin-bottom: 1rem; opacity: 0.5;">
                        <path d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z"/>
                    </svg>
                    <div>Belum ada data dari Firebase</div>
                    <div style="font-size: 0.875rem; margin-top: 0.5rem; opacity: 0.7;">Klik "Refresh Data" untuk memuat data</div>
                </div>
            </td>
        </tr>
    `;
}

function clearFirebaseTable() {
    firebaseTableData = [];
    lastFirebaseKey = null;
    renderEmptyTable();
    addLog('info', 'Tabel Firebase dibersihkan');
}

// Add animation for table rows
const styleSheet = document.createElement('style');
styleSheet.textContent = `
    @keyframes fadeIn {
        from {
            opacity: 0;
            transform: translateY(-10px);
        }
        to {
            opacity: 1;
            transform: translateY(0);
        }
    }
`;
document.head.appendChild(styleSheet);

// ===== Data Update Functions =====

// Add new data to table in real-time
function addDataToTable(newData) {
    // Add to beginning of array
    firebaseTableData.unshift(newData);

    // Keep only last 20 records in table
    if (firebaseTableData.length > 20) {
        firebaseTableData = firebaseTableData.slice(0, 20);
    }

    // Re-render table
    renderFirebaseTable();
}

function updateDashboard(data) {
    // ⚡ Throttle updates - hindari terlalu sering update
    const now = Date.now();
    if (isUpdating || (now - lastUpdateTime < MIN_UPDATE_INTERVAL)) {
        // Queue update jika sedang updating atau terlalu cepat
        updateQueue.push(data);
        return;
    }

    isUpdating = true;
    lastUpdateTime = now;

    // Debug log untuk flame
    console.log('updateDashboard called with data:', data);
    console.log('Flame value:', data.flame, 'Type:', typeof data.flame);

    // Use requestAnimationFrame untuk smoother updates
    requestAnimationFrame(() => {
        const timestamp = new Date().toLocaleTimeString('id-ID');

        // Add new data
        labels.push(timestamp);
        gasData.push(data.gas || 0);
        tempData.push(data.temperature || 0);
        humidityData.push(data.humidity || 0);

        // Trim data if exceeds max points
        trimDataArrays();

        // ⚡ Batch DOM updates - kurangi reflow
        batchUpdateUI(data);

        // Update indicators
        updateGasIndicator(data.gas || 0);
        updateThermometer(data.temperature || 0);
        updateFlameIndicator(data.flame || 0);
        updateTempTrend(data.temperature || 0);
        updateHumidityIndicator(data.humidity || 0);

        // Update charts dengan mode 'none' untuk skip animation
        updateCharts();

        // Check thresholds dengan debouncing
        checkThresholds(data);

        // Save to Firebase
        saveToFirebase(data);

        isUpdating = false;

        // Process queued updates
        if (updateQueue.length > 0) {
            const queuedData = updateQueue.shift();
            setTimeout(() => updateDashboard(queuedData), 50);
        }
    });
}

// ===== Firebase Functions =====
function saveToFirebase(data) {
    if (!firebaseInitialized || !db) {
        console.warn('Firebase not initialized, skipping save');
        return;
    }

    // Store pending data (always update with latest data)
    pendingFirebaseData = data;

    const now = Date.now();

    // Check if 5 seconds have passed since last save
    if (now - lastFirebaseSaveTime < FIREBASE_SAVE_INTERVAL) {
        // Skip saving, but keep the latest data
        console.log(`⏳ Skipping Firebase save (${Math.round((FIREBASE_SAVE_INTERVAL - (now - lastFirebaseSaveTime)) / 1000)}s remaining)`);
        return;
    }

    // It's time to save!
    lastFirebaseSaveTime = now;
    performFirebaseSave(pendingFirebaseData);
}

function performFirebaseSave(data) {
    if (!data) {
        console.warn('No data to save to Firebase');
        return;
    }

    try {
        const timestamp = Date.now();
        const timestampFormatted = new Date().toISOString();

        // Prepare data structure
        const sensorData = {
            gas: data.gas || 0,
            temperature: data.temperature || 0,
            humidity: data.humidity || 0,
            flame: data.flame || 0,
            gas_alert: data.gas_alert || 0,
            flame_alert: data.flame_alert || 0,
            system_active: data.system_active || 1,
            timestamp: timestamp,
            timestamp_iso: timestampFormatted,
            date: new Date().toLocaleDateString('id-ID'),
            time: new Date().toLocaleTimeString('id-ID')
        };

        // Save to multiple paths for better organization

        // 1. Latest readings (overwrite, keeps only the latest)
        db.ref('sensors/latest').set(sensorData)
            .then(() => {
                console.log('✓ Latest data saved to Firebase (every 5s)');
                if (Math.random() > 0.8) { // Log 20% of saves to reduce spam
                    addLog('success', 'Data terkirim ke Firebase (5s interval)');
                }
            })
            .catch((error) => {
                console.error('✗ Firebase save error (latest):', error);
                addLog('error', 'Gagal simpan ke Firebase: ' + error.message);
            });

        // 2. History log (append, keeps all readings with timestamp as key)
        db.ref('sensors/history/' + timestamp).set(sensorData)
            .then(() => {
                console.log('✓ History data saved to Firebase (every 5s)');
                // Auto-update table if it's already loaded
                if (firebaseTableData.length > 0) {
                    addDataToTable({
                        key: timestamp.toString(),
                        ...sensorData
                    });
                }
            })
            .catch((error) => {
                console.error('✗ Firebase save error (history):', error);
            });

        // 3. Alert log (only if alerts are active) - save immediately regardless of rate limit
        if (sensorData.gas_alert === 1 || sensorData.flame_alert === 1) {
            const alertData = {
                ...sensorData,
                alert_type: sensorData.gas_alert === 1 ? 'GAS' : 'FLAME',
                message: sensorData.gas_alert === 1
                    ? `Gas tinggi terdeteksi: ${sensorData.gas} ppm`
                    : `Api terdeteksi! Flame: ${sensorData.flame}`
            };

            db.ref('alerts/' + timestamp).set(alertData)
                .then(() => {
                    addLog('warning', 'Alert tersimpan ke Firebase');
                })
                .catch((error) => {
                    console.error('✗ Firebase save error (alerts):', error);
                });
        }

        // Optional: Cleanup old history data (keep last 1000 records)
        cleanupFirebaseHistory();

    } catch (error) {
        console.error('✗ Firebase error:', error);
        addLog('error', 'Firebase error: ' + error.message);
    }
}

function cleanupFirebaseHistory() {
    // Get current history count and clean up if needed
    db.ref('sensors/history').limitToLast(1000).once('value', (snapshot) => {
        const count = snapshot.numChildren();
        if (count > 1000) {
            // Delete oldest entries
            db.ref('sensors/history').limitToFirst(count - 1000).once('value', (oldSnapshot) => {
                oldSnapshot.forEach((child) => {
                    child.ref.remove();
                });
            });
        }
    });
}

// ⚡ Batch UI updates untuk mengurangi reflow
function batchUpdateUI(data) {
    // Update semua text content sekaligus
    const updates = [
        { id: 'gasValue', value: data.gas || 0 },
        { id: 'tempValue', value: (data.temperature || 0).toFixed(1) },
        { id: 'humidityValue', value: (data.humidity || 0).toFixed(1) },
        { id: 'gasChartValue', value: `${data.gas || 0} ppm` },
        { id: 'tempChartValue', value: `${(data.temperature || 0).toFixed(1)}°C` },
        { id: 'humidityChartValue', value: `${(data.humidity || 0).toFixed(1)}%` }
    ];

    updates.forEach(update => {
        const element = document.getElementById(update.id);
        if (element) {
            element.textContent = update.value;
            // Hanya add animation class untuk nilai utama
            if (['gasValue', 'tempValue', 'humidityValue'].includes(update.id)) {
                element.classList.remove('value-update');
                void element.offsetWidth; // Trigger reflow
                element.classList.add('value-update');
            }
        }
    });
}

// ⚡ Check thresholds dengan debouncing
let lastAlertTime = 0;
const ALERT_COOLDOWN = 3000; // 3 detik cooldown antara alerts

function checkThresholds(data) {
    const now = Date.now();

    // Gunakan gas_alert dari firmware jika tersedia, otherwise hitung manual
    const gasAlertActive = data.gas_alert === 1 || data.gas > gasThreshold;

    // Gas threshold check dengan cooldown
    if (gasAlertActive && (now - lastAlertTime > ALERT_COOLDOWN)) {
        showAlert(`Konsentrasi gas tinggi terdeteksi: ${data.gas} ppm`);
        addLog('warning', `Gas melebihi ambang batas: ${data.gas} ppm`);
        lastAlertTime = now;

        // Save alert to Firebase immediately (bypass 5s rate limit)
        saveAlertToFirebase(data, 'GAS', `Gas tinggi terdeteksi: ${data.gas} ppm`);
    }

    // Gunakan flame_alert dari firmware jika tersedia
    const flameAlertActive = data.flame_alert === 1 || data.flame > 0;

    // Flame detection - log untuk debugging
    if (data.flame !== undefined) {
        console.log('Checking flame threshold - flame value:', data.flame, 'flame_alert:', data.flame_alert);
    }

    // Flame detection - selalu alert tapi tanpa spam log
    if (flameAlertActive && (now - lastAlertTime > ALERT_COOLDOWN)) {
        showAlert(`API TERDETEKSI!`);
        addLog('error', `Api terdeteksi! Flame value: ${data.flame}`);
        lastAlertTime = now;

        // Save alert to Firebase immediately (bypass 5s rate limit)
        saveAlertToFirebase(data, 'FLAME', `Api terdeteksi! Flame: ${data.flame}`);
    }
}

// Immediate alert save to Firebase (bypasses rate limit)
function saveAlertToFirebase(data, alertType, message) {
    if (!firebaseInitialized || !db) {
        return;
    }

    try {
        const timestamp = Date.now();
        const timestampFormatted = new Date().toISOString();

        const alertData = {
            gas: data.gas || 0,
            temperature: data.temperature || 0,
            humidity: data.humidity || 0,
            flame: data.flame || 0,
            gas_alert: data.gas_alert || 0,
            flame_alert: data.flame_alert || 0,
            system_active: data.system_active || 1,
            timestamp: timestamp,
            timestamp_iso: timestampFormatted,
            date: new Date().toLocaleDateString('id-ID'),
            time: new Date().toLocaleTimeString('id-ID'),
            alert_type: alertType,
            message: message
        };

        db.ref('alerts/' + timestamp).set(alertData)
            .then(() => {
                console.log('✓ Alert saved immediately to Firebase');
            })
            .catch((error) => {
                console.error('✗ Firebase alert save error:', error);
            });

    } catch (error) {
        console.error('✗ Firebase alert error:', error);
    }
}

function updateValue(elementId, value) {
    const element = document.getElementById(elementId);
    element.textContent = value;
    element.classList.remove('value-update');
    void element.offsetWidth; // Trigger reflow
    element.classList.add('value-update');
}

// ⚡ Cache indicator bars untuk performa
let gasIndicatorBars = null;
let humidityIndicatorBars = null;

function updateGasIndicator(value) {
    if (!gasIndicatorBars) {
        const indicator = document.getElementById('gasIndicator');
        gasIndicatorBars = indicator.querySelectorAll('.indicator-bar');
    }

    const level = Math.min(5, Math.ceil(value / (gasThreshold / 5)));

    gasIndicatorBars.forEach((bar, index) => {
        bar.classList.remove('active', 'warning', 'danger');
        if (index < level) {
            if (value < gasThreshold * 0.5) {
                bar.classList.add('active');
            } else if (value < gasThreshold * 0.8) {
                bar.classList.add('warning');
            } else {
                bar.classList.add('danger');
            }
        }
    });
}

function updateThermometer(value) {
    if (!cachedElements.thermometerFill) {
        cachedElements.thermometerFill = document.getElementById('thermometerFill');
    }

    // Map temperature 0-50°C to 0-100%
    const percentage = Math.min(100, Math.max(0, (value / 50) * 100));
    cachedElements.thermometerFill.style.height = percentage + '%';

    // Update color based on temperature
    if (value < 20) {
        cachedElements.thermometerFill.style.background = 'linear-gradient(to top, #74b9ff, #0984e3)';
    } else if (value < 30) {
        cachedElements.thermometerFill.style.background = 'linear-gradient(to top, #fdcb6e, #ff7675)';
    } else {
        cachedElements.thermometerFill.style.background = 'linear-gradient(to top, #ff7675, #d63031)';
    }
}

function updateFlameIndicator(value) {
    // Ambil elemen langsung setiap kali untuk memastikan yang benar
    const flameStatusText = document.getElementById('flameStatusText');
    const flameStatus = document.getElementById('flameStatus');

    if (!flameStatusText || !flameStatus) {
        console.error('Flame elements not found');
        return;
    }

    // Cari elemen dalam flameStatus secara spesifik
    const statusIndicator = flameStatus.querySelector('.status-indicator');
    const statusText = flameStatus.querySelector('.status-text');
    const flameCard = document.querySelector('.flame-card');

    if (!statusIndicator || !statusText || !flameCard) {
        console.error('Flame sub-elements not found');
        return;
    }

    // Handle berbagai tipe data (string, number, boolean)
    const flameValue = parseInt(value) || 0;

    console.log('updateFlameIndicator - Value:', flameValue, 'Original:', value);

    // Reset classes
    flameCard.classList.remove('detected');
    statusIndicator.classList.remove('safe', 'warning', 'danger');

    if (flameValue > 0) {
        // Api terdeteksi
        flameCard.classList.add('detected');
        statusIndicator.classList.add('danger');
        statusText.textContent = 'Terdeteksi';
        flameStatusText.textContent = 'Api Terdeteksi';
        flameStatusText.style.color = '#ff7675';
        console.log('✓ UI Updated: Fire Detected');
    } else {
        // Normal - tidak ada api
        statusIndicator.classList.add('safe');
        statusText.textContent = 'Normal';
        flameStatusText.textContent = 'Tidak Ada Api';
        flameStatusText.style.color = '#00cec9';
        console.log('✓ UI Updated: No Fire');
    }
}

function updateTempTrend(value) {
    const trend = document.getElementById('tempTrend');
    const icon = trend.querySelector('.trend-icon');
    const text = trend.querySelector('.trend-text');

    if (tempData.length > 1) {
        const prevValue = tempData[tempData.length - 2];
        const diff = value - prevValue;

        icon.classList.remove('up', 'down');
        if (diff > 0.5) {
            icon.classList.add('up');
            icon.textContent = '↑';
            text.textContent = 'Naik';
        } else if (diff < -0.5) {
            icon.classList.add('down');
            icon.textContent = '↓';
            text.textContent = 'Turun';
        } else {
            icon.textContent = '→';
            text.textContent = 'Stabil';
        }
    }
}

function updateHumidityIndicator(value) {
    if (!humidityIndicatorBars) {
        const indicator = document.getElementById('humidityIndicator');
        humidityIndicatorBars = indicator.querySelectorAll('.indicator-bar');
    }

    const level = Math.min(5, Math.ceil(value / 20));

    humidityIndicatorBars.forEach((bar, index) => {
        bar.classList.remove('active', 'warning', 'danger');
        if (index < level) {
            if (value < 40) {
                bar.classList.add('warning');
            } else if (value <= 70) {
                bar.classList.add('active');
            } else {
                bar.classList.add('warning');
            }
        }
    });
}

function trimDataArrays() {
    while (labels.length > maxDataPoints) {
        labels.shift();
        gasData.shift();
        tempData.shift();
        humidityData.shift();
    }
}

function updateCharts() {
    // ⚡ Use 'none' mode untuk skip animation - lebih cepat untuk real-time
    if (gasChart) gasChart.update('none');
    if (tempChart) tempChart.update('none');
    if (humidityChart) humidityChart.update('none');
}

// ===== Simulation =====
function toggleSimulation() {
    const btn = document.getElementById('simulateBtn');

    if (simulationInterval) {
        clearInterval(simulationInterval);
        simulationInterval = null;
        btn.textContent = 'Simulasi Data';
        btn.classList.remove('active');
        addLog('info', 'Simulasi dihentikan');
    } else {
        simulationInterval = setInterval(simulateData, updateInterval);
        btn.textContent = 'Stop Simulasi';
        btn.classList.add('active');
        addLog('success', 'Simulasi dimulai');
    }
}

function simulateData() {
    // Generate realistic random data
    const gas = Math.floor(Math.random() * 400) + 100; // 100-500 ppm
    const temp = (Math.random() * 15 + 25).toFixed(1); // 25-40°C
    const humidity = (Math.random() * 40 + 40).toFixed(1); // 40-80%
    const flame = Math.random() > 0.8 ? 1 : 0; // Digital output: 0 or 1 (20% chance of fire)

    updateDashboard({
        gas: gas,
        temperature: parseFloat(temp),
        humidity: parseFloat(humidity),
        flame: flame
    });
}

// ===== Alert System =====
function showAlert(message) {
    const alertBanner = document.getElementById('alertBanner');
    const alertMessage = document.getElementById('alertMessage');

    alertMessage.textContent = message;
    alertBanner.classList.add('show');
}

function hideAlert() {
    const alertBanner = document.getElementById('alertBanner');
    alertBanner.classList.remove('show');
}

// ===== Logging System =====
function addLog(type, message) {
    const logContent = document.getElementById('logContent');
    const timestamp = new Date().toLocaleTimeString('id-ID');

    const logItem = document.createElement('div');
    logItem.className = `log-item log-${type}`;
    logItem.innerHTML = `
        <span class="log-time">${timestamp}</span>
        <span class="log-message">${message}</span>
    `;

    logContent.insertBefore(logItem, logContent.firstChild);

    // Keep only last 100 logs
    while (logContent.children.length > 100) {
        logContent.removeChild(logContent.lastChild);
    }

    // Also output to browser console for debugging
    console.log(`[${type.toUpperCase()}] ${timestamp}: ${message}`);
}

function clearLog() {
    const logContent = document.getElementById('logContent');
    logContent.innerHTML = `
        <div class="log-item log-info">
            <span class="log-time">--:--:--</span>
            <span class="log-message">Log dibersihkan.</span>
        </div>
    `;
    addLog('info', 'Log dibersihkan');
}

// ===== Handle Window Resize =====
window.addEventListener('resize', () => {
    if (gasChart) gasChart.resize();
    if (tempChart) tempChart.resize();
    if (humidityChart) humidityChart.resize();
});

// ===== Auto-start simulation for demo =====
// Simulation starts automatically for demo purposes
// Comment out to disable auto-start when using MQTT/ESP32
// setTimeout(() => toggleSimulation(), 1000);

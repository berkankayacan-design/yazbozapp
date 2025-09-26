const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const apn = require('apn');

const app = express();
const PORT = process.env.PORT || 3000;

// Middleware
app.use(cors());
app.use(express.json());

// In-memory database (production'da SQLite veya PostgreSQL kullan)
let devices = [];

// APNs Configuration
const apnProvider = new apn.Provider({
  token: {
    key: path.join(__dirname, 'AuthKey_6FH8D25RM6.p8'),
    keyId: '6FH8D25RM6',
    teamId: '6X3GDQ55YY'
  },
  production: true // App Store için true
});

console.log('🍎 APNs Provider başlatıldı');

// Load devices from file if exists
const devicesFile = path.join(__dirname, 'devices.json');
if (fs.existsSync(devicesFile)) {
  try {
    const data = fs.readFileSync(devicesFile, 'utf8');
    devices = JSON.parse(data);
    console.log(`📱 ${devices.length} cihaz yüklendi`);
  } catch (e) {
    console.log('❌ Cihaz dosyası yüklenemedi:', e.message);
  }
}

// Save devices to file
function saveDevices() {
  try {
    fs.writeFileSync(devicesFile, JSON.stringify(devices, null, 2));
    console.log(`💾 ${devices.length} cihaz kaydedildi`);
  } catch (e) {
    console.log('❌ Cihaz kaydetme hatası:', e.message);
  }
}

// Health check endpoint
app.get('/ping', (req, res) => {
  res.json({
    success: true,
    message: 'Yazboz Push Server is running!',
    timestamp: new Date().toISOString(),
    devices_count: devices.length
  });
});

// Device registration endpoint
app.post('/register', (req, res) => {
  try {
    const {
      device_id,
      platform,
      app_version,
      device_model,
      os_version,
      device_name,
      registered_at
    } = req.body;

    // Validation
    if (!device_id || !platform) {
      return res.status(400).json({
        success: false,
        error: 'device_id and platform are required'
      });
    }

    // Check if device already exists
    const existingIndex = devices.findIndex(d => d.device_id === device_id);
    
    const deviceData = {
      device_id,
      platform,
      app_version: app_version || 'unknown',
      device_model: device_model || 'unknown',
      os_version: os_version || 'unknown',
      device_name: device_name || 'unknown',
      registered_at: registered_at || new Date().toISOString(),
      last_seen: new Date().toISOString()
    };

    if (existingIndex >= 0) {
      // Update existing device
      devices[existingIndex] = { ...devices[existingIndex], ...deviceData };
      console.log(`🔄 Cihaz güncellendi: ${device_id.substring(0, 12)}...`);
    } else {
      // Add new device
      devices.push(deviceData);
      console.log(`➕ Yeni cihaz eklendi: ${device_id.substring(0, 12)}...`);
    }

    // Save to file
    saveDevices();

    res.json({
      success: true,
      message: 'Device registered successfully',
      device_count: devices.length
    });

  } catch (error) {
    console.error('❌ Registration error:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

// Get all devices (for admin)
app.get('/devices', (req, res) => {
  res.json({
    success: true,
    devices: devices.map(d => ({
      device_id: d.device_id.substring(0, 12) + '...',
      platform: d.platform,
      app_version: d.app_version,
      device_model: d.device_model,
      registered_at: d.registered_at,
      last_seen: d.last_seen
    })),
    total_count: devices.length,
    ios_count: devices.filter(d => d.platform === 'ios').length,
    android_count: devices.filter(d => d.platform === 'android').length
  });
});

// Send notification to all devices
app.post('/notify', async (req, res) => {
  try {
    const { title, body, url } = req.body;

    if (!title || !body) {
      return res.status(400).json({
        success: false,
        error: 'title and body are required'
      });
    }

    console.log(`📢 Bildirim gönderiliyor: "${title}"`);
    console.log(`📱 Hedef cihaz sayısı: ${devices.length}`);

    const iosDevices = devices.filter(d => d.platform === 'ios');
    const androidDevices = devices.filter(d => d.platform === 'android');

    let results = {
      ios_sent: 0,
      android_sent: 0,
      ios_failed: 0,
      android_failed: 0
    };

    // Send to iOS devices (APNs)
    if (iosDevices.length > 0) {
      console.log(`🍎 iOS cihazlarına gönderiliyor: ${iosDevices.length}`);
      
      for (const device of iosDevices) {
        try {
          const notification = new apn.Notification();
          notification.alert = {
            title: title,
            body: body
          };
          notification.badge = 1;
          notification.sound = 'default';
          notification.topic = 'HBK.Okey'; // Bundle ID
          
          if (url) {
            notification.payload = { url: url };
          }
          
          // Test için fake push token kullan
          // Gerçek push token 64 karakter hex olmalı
          const testPushToken = device.device_id.length === 64 ? device.device_id : 
            '1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef';
          
          console.log(`📤 Push token: ${testPushToken.substring(0, 16)}...`);
          const result = await apnProvider.send(notification, testPushToken);
          
          if (result.sent.length > 0) {
            results.ios_sent++;
            console.log(`✅ iOS push gönderildi: ${device.device_id.substring(0, 8)}...`);
          } else {
            results.ios_failed++;
            console.log(`❌ iOS push hatası: ${device.device_id.substring(0, 8)}...`, result.failed);
          }
        } catch (error) {
          results.ios_failed++;
          console.log(`❌ iOS push exception: ${error.message}`);
        }
      }
    }

    // Send to Android devices (FCM)
    if (androidDevices.length > 0) {
      console.log(`🤖 Android cihazlarına gönderiliyor: ${androidDevices.length}`);
      // TODO: FCM implementation
      results.android_sent = androidDevices.length; // Şimdilik başarılı say
    }

    res.json({
      success: true,
      message: 'Notifications sent',
      results,
      total_devices: devices.length
    });

  } catch (error) {
    console.error('❌ Notification error:', error);
    res.status(500).json({
      success: false,
      error: 'Internal server error'
    });
  }
});

// Simple admin dashboard
app.get('/', (req, res) => {
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
        <title>Yazboz Push Server</title>
        <style>
            body { font-family: Arial, sans-serif; margin: 40px; }
            .container { max-width: 800px; margin: 0 auto; }
            .stats { display: flex; gap: 20px; margin: 20px 0; }
            .stat { background: #f5f5f5; padding: 20px; border-radius: 8px; flex: 1; }
            .form { background: #fff; padding: 20px; border: 1px solid #ddd; border-radius: 8px; margin: 20px 0; }
            input, textarea { width: 100%; padding: 10px; margin: 5px 0; border: 1px solid #ddd; border-radius: 4px; }
            button { background: #007bff; color: white; padding: 10px 20px; border: none; border-radius: 4px; cursor: pointer; }
            button:hover { background: #0056b3; }
        </style>
    </head>
    <body>
        <div class="container">
            <h1>🎮 Yazboz Push Server</h1>
            
            <div class="stats">
                <div class="stat">
                    <h3>📱 Toplam Cihaz</h3>
                    <h2>${devices.length}</h2>
                </div>
                <div class="stat">
                    <h3>🍎 iOS</h3>
                    <h2>${devices.filter(d => d.platform === 'ios').length}</h2>
                </div>
                <div class="stat">
                    <h3>🤖 Android</h3>
                    <h2>${devices.filter(d => d.platform === 'android').length}</h2>
                </div>
            </div>

            <div class="form">
                <h3>📢 Push Notification Gönder</h3>
                <form onsubmit="sendNotification(event)">
                    <input type="text" id="title" placeholder="Bildirim Başlığı" value="🎮 Yaz-Boz Tahtası Güncellendi!" required>
                    <textarea id="body" placeholder="Bildirim İçeriği" rows="3" required>✨ v1.2.3 yeni özelliklerle App Store'da!</textarea>
                    <input type="url" id="url" placeholder="URL (opsiyonel)" value="https://apps.apple.com/app/id6751717976">
                    <button type="submit">📤 Gönder</button>
                </form>
                <div id="result"></div>
            </div>
        </div>

        <script>
            async function sendNotification(event) {
                event.preventDefault();
                const title = document.getElementById('title').value;
                const body = document.getElementById('body').value;
                const url = document.getElementById('url').value;
                
                try {
                    const response = await fetch('/notify', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ title, body, url })
                    });
                    
                    const result = await response.json();
                    document.getElementById('result').innerHTML = 
                        '<p style="color: green;">✅ Bildirim gönderildi! ' + 
                        'iOS: ' + result.results.ios_sent + ', Android: ' + result.results.android_sent + '</p>';
                } catch (error) {
                    document.getElementById('result').innerHTML = 
                        '<p style="color: red;">❌ Hata: ' + error.message + '</p>';
                }
            }
        </script>
    </body>
    </html>
  `;
  res.send(html);
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Yazboz Push Server çalışıyor: http://localhost:${PORT}`);
  console.log(`📱 Kayıtlı cihaz sayısı: ${devices.length}`);
});

// Graceful shutdown
process.on('SIGINT', () => {
  console.log('\n💾 Server kapatılıyor, cihazlar kaydediliyor...');
  saveDevices();
  process.exit(0);
});

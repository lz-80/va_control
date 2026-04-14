/**
 * AR 健身控制 - 核心控制脚本 (main.js)
 * 负责摄像头调用、MediaPipe Pose 调度、人脸识别触发以及跑步机动作识别管理
 */

// ============================================
// 第一步：设备检测（在其他初始化前执行）
// ============================================
let deviceStatus = {
    hasCamera: false,
    hasMicrophone: false,
    isDetected: false,
    canRun: false,
    voiceEnabled: false
};
window.deviceStatus = deviceStatus;

async function detectDevices() {
    const status = await deviceDetector.detect();
    Object.assign(deviceStatus, status);
    
    // 判断能否运行
    deviceStatus.canRun = deviceStatus.hasCamera;
    deviceStatus.voiceEnabled = deviceStatus.hasCamera && deviceStatus.hasMicrophone;
    
    // 显示相应的警告或提示
    displayDeviceWarning();
    
    // 初始化语音控制器
    if (typeof initVoiceController === 'function') {
        initVoiceController();
    }
    
    // 初始化由底部的 initializeCamera 处理
    
    return deviceStatus;
}

function displayDeviceWarning() {
    const warningEl = document.getElementById('device-warning');
    const titleEl = document.getElementById('warning-title');
    const messageEl = document.getElementById('warning-message');
    const instructionEl = document.getElementById('warning-instruction');
    
    if (deviceStatus.canRun) {
        // 隐藏警告
        warningEl.classList.add('hidden');
        
        // 如果只有摄像头没有麦克风，显示控制台警告
        if (!deviceStatus.voiceEnabled) {
            console.warn("⚠️ 未检测到麦克风，语音识别功能已禁用");
        }
    } else if (deviceStatus.hasCamera && !deviceStatus.hasMicrophone) {
        // 只有麦克风没有摄像头 - 这种情况不应该出现，因为 canRun = hasCamera
    } else {
        // 没有摄像头或摄像头启动失败 - 显示红色错误
        warningEl.classList.remove('hidden', 'no-mic');
        warningEl.classList.add('no-camera');
        
        titleEl.textContent = '❌ 摄像头不可用';
        messageEl.textContent = '无法运行应用，需要摄像头以使用手势识别和身体追踪功能';
        
        instructionEl.innerHTML = `
            <strong>请检查以下事项：</strong>
            <ol>
                <li>确认计算机连接了摄像头设备</li>
                <li>检查摄像头是否被其他应用占用</li>
                <li><strong>确认浏览器具有摄像头权限（页面加载时会弹出权限请求，请点击"允许"）</strong></li>
                <li>如果使用HTTP访问，尝试使用HTTPS（运行服务器时添加 --ssl 参数）</li>
                <li>如果使用HTTPS访问，检查证书是否有效</li>
                <li>尝试使用其他浏览器重新加载此页面</li>
            </ol>
        `;
    }
}

// 在所有其他初始化之前执行设备检测
if (!window.deviceDetectionStarted) {
    window.deviceDetectionStarted = true;
    detectDevices().catch(err => {
        console.error("设备检测异常:", err);
        deviceStatus.canRun = false;
    });
}

const videoElement = document.getElementById('input_video');
const canvasElement = document.getElementById('output_canvas');
const loadingElement = document.getElementById('loading');

// 初始化核心模块
const gesture = new GestureProcessor(); // 动作姿态识别
const ui = new GameUI(canvasElement);  // 画布渲染引擎

// 用于存储语音识别结果并在 UI 上显示
let voiceStatus = {
    text: "",      // 识别到的原始文本
    intent: "",    // 匹配到的指令
    state: "idle", // 当前语音控制状态
    clearTimer: null // 用于几秒后清除显示的定时器
};

let voiceController = null;
function initVoiceController() {
    if (deviceStatus.voiceEnabled) {
        voiceController = new VoiceController((intent, text) => {
            // 记录语音识别结果
            voiceStatus.text = text || "";
            voiceStatus.intent = intent || "";
            voiceStatus.state = voiceController.state;  // 更新状态
            
            // 清除之前的定时器，重新设置 3 秒后清空显示
            if (voiceStatus.clearTimer) clearTimeout(voiceStatus.clearTimer);
            voiceStatus.clearTimer = setTimeout(() => {
                voiceStatus.text = "";
                voiceStatus.intent = "";
            }, 3000);

            if (intent) {
                handleVoiceCommand(intent);
            }
        });
        window.voiceController = voiceController;
    } else {
        // 创建一个禁用的虚拟对象，防止代码崩溃
        voiceController = {
            isListening: false,
            isModelLoaded: false,
            state: 'disabled',
            start: () => Promise.resolve(),
            stop: () => {},
            _isStarting: false
        };
        window.voiceController = voiceController;
    }
}

// 移除默认自动启动，改为由手势检测动态触发
// voiceController.start();
 
 function handleVoiceCommand(intent) {
    // 如果语音未启用，忽略命令
    if (!deviceStatus.voiceEnabled) return;
    
    const now = Date.now();
    console.log(`[Voice Action] ${intent}`);
    
    if (intent === "停止") {
        treadmill.speed = 0;
        treadmill.status = 'STOPPED';
        speedChange.active = false;
        speedChange.isGradual = false;
        playBeep(400);
        syncToAndroid("STOP", "0.0");
    } else if (intent === "加速" && !speedChange.active) {
        speedChange.active = true;
        speedChange.direction = 1;
        speedChange.ratePerSecond = 0.2;
        speedChange.durationMs = 5000;
        speedChange.endTime = now + speedChange.durationMs;
        speedChange.lastSecondTime = now;
        treadmill.status = 'ACCELERATING';
        playBeep(800);
        syncToAndroid("ACCELERATE_START", treadmill.speed.toFixed(1));
    } else if (intent === "减速" && !speedChange.active) {
        speedChange.active = true;
        speedChange.direction = -1;
        speedChange.ratePerSecond = 0.2;
        speedChange.durationMs = 5000;
        speedChange.endTime = now + speedChange.durationMs;
        speedChange.lastSecondTime = now;
        treadmill.status = 'DECELERATING';
        playBeep(600);
        syncToAndroid("DECELERATE_START", treadmill.speed.toFixed(1));
    } else if (intent === "开始") {
        // 如果已经停止，可以作为启动指令
        if (treadmill.status === 'STOPPED') {
            handleVoiceCommand("加速");
        }
    }
}

// 跑步机状态变量
let treadmill = {
    speed: 0.0,
    status: 'STOPPED', // 'STOPPED', 'RUNNING', 'ACCELERATING', 'DECELERATING', 'GRADUAL_STOPPING'
    maxSpeed: 12.0,
    minSpeed: 0.0,
    lastSyncMsg: "" // 用于显示调试同步指令
};

// 速度平滑变化变量
let speedChange = {
    active: false,
    direction: 0, // 1 为加速，-1 为减速
    endTime: 0,
    lastSecondTime: 0, // 用于记录每一秒的提示音时间
    ratePerSecond: 0.2,
    durationMs: 5000,
    isGradual: false // 是否处于平缓停止（双区触发）
};

// 状态变量
let last_frame_time = Date.now();

// 全局设置
let settings = {
    showVideo: false, // 默认不显示视频
    showSkeleton: true
};

// 初始状态同步
videoElement.style.opacity = "0";

// 暴露切换函数给全局
window.toggleVideo = () => {
    settings.showVideo = !settings.showVideo;
    videoElement.style.opacity = settings.showVideo ? "1" : "0";
    console.log(`Video display toggled: ${settings.showVideo}`);
};

window.toggleSkeleton = () => {
    settings.showSkeleton = !settings.showSkeleton;
    console.log(`Skeleton display toggled: ${settings.showSkeleton}`);
};

// 人脸识别状态变量
let recognized_name = window.ENABLE_FACE_RECOGNITION ? "None" : "";
let face_identified = false; // 是否已完成识别
let is_recognizing = false;  // 是否正在执行识别过程
let last_recognition_time = 0; // 上次识别尝试时间
const RECOGNITION_THROTTLE = 2000; // 识别频率限制 (ms)
let server_ready = false;    // 后端服务器是否就绪
let models_loaded = false;   // 前端 face-api 模型是否加载完成
let face_database = [];      // 已存入人脸特征库的数组 [{name, descriptor}]
let enable_face_recognition = window.ENABLE_FACE_RECOGNITION || false; // 是否启用人脸识别

// face-api.js 模型路径配置
const FACE_API_MODELS_URL = window.USE_LOCAL_LIBS ? 'models/face-api/' : 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api/model/';

/**
 * 本地人脸数据库管理 (IndexedDB)
 */
class LocalFaceDB {
    constructor() {
        this.dbName = 'FaceRecognitionDB';
        this.dbVersion = 1;
        this.db = null;
    }

    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(this.dbName, this.dbVersion);
            request.onupgradeneeded = (event) => {
                const db = event.target.result;
                if (!db.objectStoreNames.contains('faces')) {
                    db.createObjectStore('faces', { keyPath: 'id', autoIncrement: true });
                }
            };
            request.onsuccess = (event) => {
                this.db = event.target.result;
                resolve();
            };
            request.onerror = (event) => reject(event.target.error);
        });
    }

    async getAll() {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['faces'], 'readonly');
            const store = transaction.objectStore('faces');
            const request = store.getAll();
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async add(name, descriptor, imageBase64) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['faces'], 'readwrite');
            const store = transaction.objectStore('faces');
            const request = store.add({ 
                name, 
                descriptor: Array.from(descriptor), 
                image: imageBase64, 
                timestamp: Date.now(),
                filename: new Date().toLocaleString().replace(/[\/\s:]/g, '') + '.jpg' // 记录文件名
            });
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    async updateUserName(oldName, newName) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['faces'], 'readwrite');
            const store = transaction.objectStore('faces');
            const request = store.openCursor();
            request.onsuccess = (event) => {
                const cursor = event.target.result;
                if (cursor) {
                    if (cursor.value.name === oldName) {
                        const updateData = cursor.value;
                        updateData.name = newName;
                        cursor.update(updateData);
                    }
                    cursor.continue();
                } else {
                    resolve();
                }
            };
            request.onerror = (event) => reject(event.target.error);
        });
    }

    async deleteUser(userName) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['faces'], 'readwrite');
            const store = transaction.objectStore('faces');
            const request = store.openCursor();
            request.onsuccess = (event) => {
                const cursor = event.target.result;
                if (cursor) {
                    if (cursor.value.name === userName) {
                        cursor.delete();
                    }
                    cursor.continue();
                } else {
                    resolve();
                }
            };
            request.onerror = (event) => reject(event.target.error);
        });
    }

    async delete(id) {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['faces'], 'readwrite');
            const store = transaction.objectStore('faces');
            const request = store.delete(id);
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    async clear() {
        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction(['faces'], 'readwrite');
            const store = transaction.objectStore('faces');
            const request = store.clear();
            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }
}

const localDB = new LocalFaceDB();
window.localDB = localDB; // 暴露给全局以便 index.html 调用

/**
 * 渲染人脸管理列表 (按用户文件夹分组)
 */
window.renderFaceList = async function() {
    const grid = document.getElementById('face-grid');
    if (!grid) return;
    
    grid.innerHTML = '加载中...';
    try {
        const allRecords = await localDB.getAll();
        grid.innerHTML = '';
        
        if (allRecords.length === 0) {
            grid.innerHTML = '暂无本地人脸数据';
            return;
        }

        // 按用户名分组 (模拟文件夹)
        const groups = {};
        allRecords.forEach(r => {
            if (!groups[r.name]) {
                groups[r.name] = {
                    name: r.name,
                    count: 0,
                    latestImage: r.image,
                    latestTimestamp: 0
                };
            }
            groups[r.name].count++;
            if (r.timestamp > groups[r.name].latestTimestamp) {
                groups[r.name].latestTimestamp = r.timestamp;
                groups[r.name].latestImage = r.image;
            }
        });

        Object.values(groups).sort((a, b) => b.latestTimestamp - a.latestTimestamp).forEach(group => {
            const item = document.createElement('div');
            item.className = 'face-item folder-item';
            item.innerHTML = `
                <div class="folder-icon">📁</div>
                <img src="${group.latestImage}" alt="${group.name}">
                <div class="name" title="${group.name}">${group.name}</div>
                <div class="info">${group.count} 张图片</div>
                <div class="actions">
                    <button class="edit-btn" onclick="renameUserEntry('${group.name}')">重命名</button>
                    <button class="delete-btn" onclick="deleteUserEntry('${group.name}')">删除</button>
                </div>
            `;
            grid.appendChild(item);
        });
    } catch (e) {
        grid.innerHTML = '加载失败: ' + e.message;
    }
};

/**
 * 重命名用户 (文件夹)
 */
window.renameUserEntry = async function(oldName) {
    const newName = prompt(`请输入 "${oldName}" 的新名称:`, oldName);
    if (newName && newName !== oldName) {
        try {
            await localDB.updateUserName(oldName, newName);
            // 同步更新内存中的识别库 (可选，刷新页面最稳妥)
            face_database.forEach(f => {
                if (f.name === oldName) f.name = newName;
            });
            window.renderFaceList();
        } catch (e) {
            alert("重命名失败: " + e.message);
        }
    }
};

/**
 * 删除整个用户文件夹
 */
window.deleteUserEntry = async function(userName) {
    if (confirm(`确定要删除用户 "${userName}" 及其所有照片记录吗？`)) {
        await localDB.deleteUser(userName);
        // 从内存中移除
        face_database = face_database.filter(f => f.name !== userName);
        window.renderFaceList();
    }
};

/**
 * 删除单个人脸条目 (保留旧函数名，兼容性考虑)
 */
window.deleteFaceEntry = async function(id) {
    if (confirm("确定要删除这张人脸记录吗？")) {
        await localDB.delete(id);
        window.renderFaceList(); // 刷新列表
        // 注意：这里不强制刷新页面，但识别特征库 face_database 在内存中依然存在旧数据
        // 如果需要彻底生效，建议提醒用户刷新或手动更新 face_database
    }
};

/**
 * 重置识别状态，强制下一次循环重新执行识别
 */
window.resetRecognition = function() {
    face_identified = false;
    recognized_name = window.ENABLE_FACE_RECOGNITION ? "None" : "";
    last_recognition_time = 0;
    console.log("Recognition state reset for update.");
};

/**
 * 加载人脸识别模型并初始化本地特征库
 */
async function loadModelsAndDatabase() {
    if (!enable_face_recognition) {
        recognized_name = "";
        server_ready = true;
        return;
    }

    try {
        recognized_name = "Loading Face Models...";
        if (typeof faceapi !== 'undefined' && faceapi.tf) {
            await faceapi.tf.setBackend('webgl');
        }

        await Promise.all([
            faceapi.nets.ssdMobilenetv1.loadFromUri(FACE_API_MODELS_URL),
            faceapi.nets.faceLandmark68Net.loadFromUri(FACE_API_MODELS_URL),
            faceapi.nets.faceRecognitionNet.loadFromUri(FACE_API_MODELS_URL)
        ]);
        
        console.log("Models loaded. Initializing local database...");
        recognized_name = "Loading Local DB...";
        
        await localDB.init();
        const localFaces = await localDB.getAll();
        
        face_database = localFaces.map(f => ({
            name: f.name,
            descriptor: new Float32Array(f.descriptor)
        }));
        
        console.log(`Database initialized with ${face_database.length} local users.`);
        models_loaded = true;
        server_ready = true;
        recognized_name = "None";
    } catch (e) {
        console.error("Initialization failed:", e);
        recognized_name = "Error: Init Failed";
    }
}
loadModelsAndDatabase();

const faceCanvas = document.createElement('canvas');
const faceCtx = faceCanvas.getContext('2d');

async function recognizeFace(landmarks) {
    if (is_recognizing || !models_loaded) return;
    is_recognizing = true;
    try {
        const vw = videoElement.videoWidth;
        const vh = videoElement.videoHeight;
        faceCanvas.width = vw;
        faceCanvas.height = vh;
        faceCtx.drawImage(videoElement, 0, 0, vw, vh);
        const full_detection = await faceapi.detectSingleFace(faceCanvas).withFaceLandmarks().withFaceDescriptor();
        if (!full_detection) {
            face_identified = false;
            return;
        }
        const input_descriptor = full_detection.descriptor;
        let best_match = { name: "Unknown", distance: 1.0 };
        for (const entry of face_database) {
            const distance = faceapi.euclideanDistance(input_descriptor, entry.descriptor);
            if (distance < best_match.distance) {
                best_match = { name: entry.name, distance: distance };
            }
        }
        const box = full_detection.detection.box;
        const padW = box.width * 0.5;
        const padH = box.height * 0.5;
        const cropCanvas = document.createElement('canvas');
        cropCanvas.width = 300;
        cropCanvas.height = 300;
        const cropCtx = cropCanvas.getContext('2d');
        cropCtx.drawImage(faceCanvas, Math.max(0, box.x - padW/2), Math.max(0, box.y - padH/2), box.width + padW, box.height + padH, 0, 0, 300, 300);
        const base64Img = cropCanvas.toDataURL('image/jpeg', 0.9);

        if (best_match.distance < 0.6) {
            recognized_name = best_match.name;
            face_identified = true;
            
            // 匹配成功：同样保存一张当前截图到该用户的“文件夹”下
            await localDB.add(recognized_name, input_descriptor, base64Img);
            console.log(`Matched and updated local user: ${recognized_name}`);
        } else {
            // 匹配失败：作为新用户注册
            const now_date = new Date();
            const timestampStr = `${now_date.getFullYear()}${(now_date.getMonth()+1).toString().padStart(2, '0')}${now_date.getDate().toString().padStart(2, '0')}_${now_date.getHours().toString().padStart(2, '0')}${now_date.getMinutes().toString().padStart(2, '0')}${now_date.getSeconds().toString().padStart(2, '0')}`;
            const newName = `User_${timestampStr}`;
            
            await localDB.add(newName, input_descriptor, base64Img);
            
            recognized_name = newName;
            face_identified = true;
            face_database.push({ name: newName, descriptor: input_descriptor });
            console.log(`Registered new local user: ${newName}`);
        }
    } catch (e) {
        console.error("Local face recognition/registration failed:", e);
        face_identified = false;
    } finally {
        is_recognizing = false;
    }
}

/**
 * 将指令同步到安卓系统 (WebView Bridge)
 */
function syncToAndroid(command, value) {
    if (window.AndroidInterface) {
        try {
            // 调用安卓注入的 JS 接口
            // 假设安卓端定义的接口名为 AndroidInterface，方法名为 onCommand
            window.AndroidInterface.onCommand(command, value.toString());
            console.log(`[Android Sync] Command: ${command}, Value: ${value}`);
        } catch (e) {
            console.error("Failed to sync to Android:", e);
        }
    } else {
        // 安卓端未就绪时，在画面输出调试信息
        let desc = "指令同步（调试）: ";
        if (command === "ACCELERATE_START") desc += "开始加速指令";
        else if (command === "DECELERATE_START") desc += "开始减速指令";
        else if (command === "STOP") desc += "停止指令";
        else if (command === "SPEED_UPDATE") desc += "同步速度至 " + value;
        else if (command === "COMMAND_COMPLETE") desc += "指令执行完成";
        
        treadmill.lastSyncMsg = desc;
        // 3秒后自动清除调试提示
        setTimeout(() => { if(treadmill.lastSyncMsg === desc) treadmill.lastSyncMsg = ""; }, 3000);
    }
}

/**
 * 处理跑步机速度逻辑
 */
function updateTreadmillSpeed(now, deltaTime) {
    if (speedChange.active) {
        if (now < speedChange.endTime) {
            // 计算自启动以来的总时间（秒）
            const elapsed = (speedChange.durationMs - (speedChange.endTime - now)) / 1000;
            const deltaSpeed = (deltaTime / 1000) * speedChange.ratePerSecond;
            treadmill.speed += deltaSpeed * speedChange.direction;
            treadmill.speed = Math.max(treadmill.minSpeed, Math.min(treadmill.maxSpeed, treadmill.speed));

            // 如果在减速过程中速度 < 0.1，强制设为 0 并停止
            // 修复 Bug：只有在减速方向（direction < 0）且速度极低时才触发停止，防止加速起始阶段被重置
            if (speedChange.direction < 0 && treadmill.speed < 0.1) {
                treadmill.speed = 0.0;
                treadmill.status = 'STOPPED';
                speedChange.active = false;
                speedChange.isGradual = false;
                syncToAndroid("STOP", "0.0");
                return;
            }

            treadmill.status = speedChange.isGradual ? 'GRADUAL_STOPPING' : (speedChange.direction > 0 ? 'ACCELERATING' : 'DECELERATING');

            // 每一秒播放一次提示音，并同步当前速度到安卓
            if (now - speedChange.lastSecondTime >= 1000) {
                playBeep(speedChange.isGradual ? 400 : (speedChange.direction > 0 ? 800 : 600));
                syncToAndroid("SPEED_UPDATE", treadmill.speed.toFixed(1));
                speedChange.lastSecondTime = now;
            }
        } else {
            speedChange.active = false;
            speedChange.isGradual = false;
            // 同样在结束时判断速度
            if (treadmill.speed < 0.1) {
                treadmill.speed = 0.0;
                treadmill.status = 'STOPPED';
            } else {
                treadmill.status = 'RUNNING';
            }
            syncToAndroid("COMMAND_COMPLETE", treadmill.speed.toFixed(1));
        }
    } else {
        // 如果没有活跃的加减速任务，但速度依然 < 0.1，也设为停止
        if (treadmill.speed > 0 && treadmill.speed < 0.1) {
            treadmill.speed = 0.0;
            treadmill.status = 'STOPPED';
        }
    }
}

/**
 * MediaPipe Pose 结果回调函数
 */
function onResults(results) {
    if (loadingElement) loadingElement.style.display = 'none';

    const now = Date.now();
    const deltaTime = now - last_frame_time;
    last_frame_time = now;

    if (canvasElement.width !== window.innerWidth || canvasElement.height !== window.innerHeight) {
        canvasElement.width = window.innerWidth;
        canvasElement.height = window.innerHeight;
    }

    const vw = videoElement.videoWidth;
    const vh = videoElement.videoHeight;
    const cw = canvasElement.width;
    const ch = canvasElement.height;

    const mapPoint = (lm) => {
        const videoAspect = vw / vh;
        const canvasAspect = cw / ch;
        let scale, offsetX = 0, offsetY = 0;
        if (canvasAspect > videoAspect) {
            scale = cw / vw;
            offsetY = (vh * scale - ch) / 2;
        } else {
            scale = ch / vh;
            offsetX = (vw * scale - cw) / 2;
        }
        return {
            x: (1.0 - lm.x) * vw * scale - offsetX,
            y: lm.y * vh * scale - offsetY,
            visibility: lm.visibility
        };
    };

    const pose_present = !!results.poseLandmarks;
    let gesture_result = { 
        action: "NONE", 
        boxes: { left: null, right: null },
        timers: { ACCELERATE: 0, DECELERATE: 0 },
        threshold: 500,
        voiceControlActive: false
    };
    let hand_landmarks = []; // 用于传递给 UI 渲染

    if (pose_present) {
        const lm = results.poseLandmarks;
        if (enable_face_recognition && lm[0].visibility > 0.5) {
            // 只有在未识别且非识别中，且距离上次识别超过限制时才尝试识别
            if (!face_identified && !is_recognizing && server_ready && (now - last_recognition_time > RECOGNITION_THROTTLE)) {
                last_recognition_time = now;
                recognizeFace(lm);
            }
        } else if (enable_face_recognition) {
            face_identified = false;
            recognized_name = "None";
            last_recognition_time = 0; // 丢失后重置，下次立即尝试
        }

        // 识别动作
        gesture_result = gesture.detectAction(lm, speedChange.active);

        // --- 核心优化：手势控制语音识别（仅在有麦克风时） ---
        // 只有当抬手接近嘴部时，才开启 JS 语音识别；否则停止，以节省算力
        if (deviceStatus.voiceEnabled && voiceController && voiceController.isModelLoaded) {
            if (gesture_result.voiceControlActive) {
                // start 是异步的，防止重复调用导致获取麦克风冲突
                if (!voiceController.isListening && !voiceController._isStarting) {
                    voiceController._isStarting = true;
                    voiceController.start().finally(() => {
                        voiceController._isStarting = false;
                    });
                }
            } else {
                // 修改为纯粹的"对讲机"逻辑 (Push-to-talk)
                // 手一放下，就立刻强制停止录音，并由内部的 finishStream() 触发结果计算
                if (voiceController.isListening) {
                    voiceController.stop();
                }
            }
            // 更新语音状态
            voiceStatus.state = voiceController.state;
        }

        // 如果处于平缓停止降速过程中，不响应任何新指令（除了传统的交叉手腕强行停止）
        const isGradualLock = speedChange.active && speedChange.isGradual;

        if (gesture_result.action === "STOP") {
            treadmill.speed = 0;
            treadmill.status = 'STOPPED';
            speedChange.active = false;
            speedChange.isGradual = false;
            playBeep(400);
            syncToAndroid("STOP", "0.0");
        } else if (!isGradualLock) {
            if (gesture_result.action === "GRADUAL_STOP" && !speedChange.isGradual) {
                // 双区同时激活 -> 平缓降速到0
                speedChange.active = true;
                speedChange.direction = -1;
                speedChange.isGradual = true;
                treadmill.status = 'GRADUAL_STOPPING'; // 立即更新状态，确保 UI 提示正确
                // 维持正常减速速率 0.2 km/h 每秒
                speedChange.ratePerSecond = 0.2; 
                speedChange.endTime = now + (treadmill.speed / speedChange.ratePerSecond) * 1000 + 500;
                speedChange.durationMs = speedChange.endTime - now;
                speedChange.lastSecondTime = now;
                playBeep(400);
                syncToAndroid("STOP", "0.0");
            } else if (gesture_result.action === "ACCELERATE_TRIGGER" && !speedChange.active) {
                speedChange.active = true;
                speedChange.direction = 1;
                speedChange.ratePerSecond = 0.2;
                speedChange.durationMs = 5000;
                speedChange.endTime = now + speedChange.durationMs;
                speedChange.lastSecondTime = now;
                treadmill.status = 'ACCELERATING'; // 立即更新状态
                playBeep(800);
                syncToAndroid("ACCELERATE_START", treadmill.speed.toFixed(1));
            } else if (gesture_result.action === "DECELERATE_TRIGGER" && !speedChange.active) {
                speedChange.active = true;
                speedChange.direction = -1;
                speedChange.ratePerSecond = 0.2;
                speedChange.durationMs = 5000;
                speedChange.endTime = now + speedChange.durationMs;
                speedChange.lastSecondTime = now;
                treadmill.status = 'DECELERATING'; // 立即更新状态
                playBeep(600);
                syncToAndroid("DECELERATE_START", treadmill.speed.toFixed(1));
            }
        }

        // 提取并映射所有手部关键点
        const handIndices = [15, 16, 17, 18, 19, 20, 21, 22];
        hand_landmarks = handIndices.map(i => mapPoint(lm[i]));

        // 更新 UI 标识点轨迹
        ui.updateTrail(mapPoint(lm[15]), mapPoint(lm[16]), mapPoint(lm[13]), mapPoint(lm[14]));
        ui.updateSkeleton(lm, mapPoint);
    }

    // 更新速度逻辑
    updateTreadmillSpeed(now, deltaTime);

    // 绘制 UI
    ui.draw(treadmill, gesture_result, pose_present, recognized_name, mapPoint, hand_landmarks, settings, voiceStatus);

    // --- 核心优化：人体丢失时关闭语音识别（仅在有语音时）---
    if (!pose_present && deviceStatus.voiceEnabled && voiceController) {
        voiceController.stop();
    }
}

function playBeep(freq) {
    try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = audioCtx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
        osc.connect(audioCtx.destination);
        osc.start();
        osc.stop(audioCtx.currentTime + 0.1);
    } catch(e) {}
}

const pose = new Pose({
    locateFile: (file) => window.USE_LOCAL_LIBS ? `models/pose/${file}` : `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${file}`
});
pose.setOptions({ modelComplexity: 1, smoothLandmarks: true, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
pose.onResults(onResults);

const camera = new Camera(videoElement, {
    onFrame: async () => { await pose.send({ image: videoElement }); },
    width: 640, height: 480
});

// 设备初始化函数 - 仅在检测到摄像头时执行
async function initializeCamera() {
    // 等待设备检测完成
    if (!deviceStatus.isDetected) {
        await new Promise(resolve => {
            const checkInterval = setInterval(() => {
                if (deviceStatus.isDetected) {
                    clearInterval(checkInterval);
                    resolve();
                }
            }, 100);
        });
    }
    
    // 如果没有摄像头，不继续初始化
    if (!deviceStatus.canRun) {
        console.error("❌ 摄像头不可用，无法启动应用");
        loadingElement.innerText = "缺少摄像头，无法运行应用";
        loadingElement.style.color = '#ff4444';
        return;
    }
    
    // 尝试请求权限
    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        try {
            // 根据麦克风可用性决定是否请求麦克风权限
            const constraints = { 
                video: true, 
                audio: deviceStatus.voiceEnabled // 仅在有麦克风时请求麦克风权限
            };
            
            const stream = await navigator.mediaDevices.getUserMedia(constraints);
            // 释放流，因为 Camera 工具和 Web Speech API 会各自重新获取需要的流
            stream.getTracks().forEach(track => track.stop());
            
            // 权限获取成功后，启动摄像头
            camera.start().catch(e => {
                loadingElement.innerText = "摄像头启动失败，请检查权限。";
            });
        } catch (err) {
            console.error("获取权限失败:", err);
            loadingElement.innerText = "请允许摄像头权限以使用本功能！\n(注意：非 localhost 环境必须使用 HTTPS)";
            if (deviceStatus.voiceEnabled) {
                loadingElement.innerText += "\n麦克风权限也是必需的";
            }
        }
    } else {
        // 降级处理
        camera.start().catch(e => {
            loadingElement.innerText = "摄像头启动失败，请检查权限。";
        });
    }
}

// 在页面完全加载后启动摄像头初始化
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeCamera);
} else {
    initializeCamera();
}

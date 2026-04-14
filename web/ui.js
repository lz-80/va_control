/**
 * 跑步机 UI 渲染引擎 (ui.js)
 * 负责 Canvas 绘图，包括骨架线、UI 文字、交互区域及跑步机状态显示
 */

class GameUI {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
        this.trail = [];     // 关键点历史轨迹
        this.skeleton = null; // 骨架线连接数据
    }

    /**
     * 主绘制函数
     */
    draw(treadmill, gesture_result, pose_present, recognized_name, mapPoint, hand_landmarks, settings = { showVideo: true, showSkeleton: true }, voiceStatus = { text: "", intent: "" }) {
        const { width: w, height: h } = this.canvas;
        
        // 如果不显示视频，背景填充为黑色；否则清空透明，让底层的 <video> 露出来
        if (!settings.showVideo) {
            this.ctx.fillStyle = 'black';
            this.ctx.fillRect(0, 0, w, h);
        } else {
            this.ctx.clearRect(0, 0, w, h);
        }

        // 1. 绘制交互区域 (加速区/减速区)
        this.drawZones(w, h, gesture_result);

        // 2. 绘制手部包围盒
        if (settings.showSkeleton && gesture_result && gesture_result.boxes) {
            const handRatioThreshold = gesture_result.handRatioThreshold || 0.1;
            const shoulderDist = gesture_result.shoulderDist || 0.2;
            this.drawHandBox(gesture_result.boxes.left, 'rgba(255, 255, 255, 0.8)', mapPoint, handRatioThreshold, shoulderDist);
            this.drawHandBox(gesture_result.boxes.right, 'rgba(255, 255, 255, 0.8)', mapPoint, handRatioThreshold, shoulderDist);
        }

        // 3. 绘制手部所有关键点
        if (settings.showSkeleton && hand_landmarks && hand_landmarks.length > 0) {
            this.drawHandLandmarks(hand_landmarks);
        }

        // 4. 绘制人体骨架线 (包含颈部连接)
        if (settings.showSkeleton) {
            this.drawSkeleton();
        }

        // 5. 绘制关键点轨迹
        this.drawTrail();

        // 6. 绘制 UI 文字信息
        this.drawStatus(treadmill, gesture_result.action, recognized_name, w, h);

        // 7. 绘制画面顶部的状态提示
        this.drawTopStatus(treadmill, w, h);

        // 绘制语音控制状态及识别结果
        this.drawVoiceStatus(gesture_result.voiceControlActive, voiceStatus, w, h);

        // 绘制安卓同步调试信息
        if (treadmill.lastSyncMsg) {
            this.ctx.font = '16px Arial';
            this.ctx.fillStyle = 'orange';
            this.ctx.textAlign = 'center';
            this.ctx.fillText(treadmill.lastSyncMsg, w / 2, 90);
        }

        // 8. 绘制人体丢失提示
        if (!pose_present) {
            this.ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
            this.ctx.fillRect(0, 0, w, h);
            this.ctx.font = '40px Arial';
            this.ctx.fillStyle = 'white';
            this.ctx.textAlign = 'center';
            this.ctx.fillText("未检测到人体 (NO POSE DETECTED)", w / 2, h / 2);
        }
    }

    /**
     * 绘制加减速感应区及进度条
     */
    drawZones(w, h, gesture_result) {
        const zoneW = w / 3;
        const zoneH = h * (2/3); // 高度扩展为 2/3
        const threshold = (gesture_result && gesture_result.threshold) || 500;
        const timers = (gesture_result && gesture_result.timers) || { ACCELERATE: 0, DECELERATE: 0 };
        const zoneStates = (gesture_result && gesture_result.zoneStates) || { ACCELERATE: 'NONE', DECELERATE: 'NONE' };

        // 状态对应的样式
        const drawZoneWithState = (x, y, width, height, state, type) => {
            let fillStyle = type === 'ACCEL' ? 'rgba(0, 255, 0, 0.1)' : 'rgba(255, 0, 0, 0.1)';
            let strokeStyle = type === 'ACCEL' ? 'rgba(0, 255, 0, 0.3)' : 'rgba(255, 0, 0, 0.3)';
            let lineWidth = 2;
            let lineDash = [];

            if (state === 'ACTIVE') {
                fillStyle = 'rgba(150, 150, 150, 0.4)'; // 已激活：暗白色，半透明
                strokeStyle = 'white';
                lineWidth = 4;
            } else if (state === 'ENTERING') {
                // fillStyle 保持为红/绿半透明
                strokeStyle = 'white';
                lineWidth = 6;
                lineDash = []; // 进入中：白色实线
            }

            // 绘制填充
            this.ctx.fillStyle = fillStyle;
            this.ctx.fillRect(x, y, width, height);

            // 绘制边框
            this.ctx.save();
            this.ctx.strokeStyle = strokeStyle;
            this.ctx.lineWidth = lineWidth;
            if (lineDash.length > 0) this.ctx.setLineDash(lineDash);
            this.ctx.strokeRect(x, y, width, height);
            this.ctx.restore();

            // 绘制进度条 (仅进入中)
            if (state === 'ENTERING') {
                const timer = type === 'ACCEL' ? timers.ACCELERATE : timers.DECELERATE;
                if (timer > 0) {
                    this.drawProgressCircle(x + width / 2, y + height / 2, 40, timer / threshold, type === 'ACCEL' ? '#00FF00' : '#FF0000');
                }
            }
        };

        // 绘制减速区 (左上)
        drawZoneWithState(0, 0, zoneW, zoneH, zoneStates.DECELERATE, 'DECEL');

        // 绘制加速区 (右上)
        drawZoneWithState(w - zoneW, 0, zoneW, zoneH, zoneStates.ACCELERATE, 'ACCEL');
    }

    /**
     * 绘制圆形进度条
     */
    drawProgressCircle(x, y, radius, progress, color) {
        this.ctx.beginPath();
        this.ctx.arc(x, y, radius, 0, 2 * Math.PI);
        this.ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
        this.ctx.lineWidth = 6;
        this.ctx.stroke();

        this.ctx.beginPath();
        this.ctx.arc(x, y, radius, -Math.PI / 2, -Math.PI / 2 + 2 * Math.PI * progress);
        this.ctx.strokeStyle = color;
        this.ctx.lineWidth = 6;
        this.ctx.stroke();
    }

    /**
     * 绘制手部包围盒及对角线比例 (用于调试)
     */
    drawHandBox(box, color, mapPoint, handRatioThreshold, shoulderDist) {
        if (!box) return;
        const p_min = mapPoint({ x: box.x_min, y: box.y_min });
        const p_max = mapPoint({ x: box.x_max, y: box.y_max });
        
        // 由于 mapPoint 进行了水平翻转，p_min.x 和 p_max.x 的大小顺序会颠倒
        const left = Math.min(p_min.x, p_max.x);
        const right = Math.max(p_min.x, p_max.x);
        const top = Math.min(p_min.y, p_max.y);
        const bottom = Math.max(p_min.y, p_max.y);
        const centerX = (left + right) / 2;
        const centerY = (top + bottom) / 2;

        const isFullyIn = box.isFullyInAccel || box.isFullyInDecel;
        
        // 绘制包围盒
        this.ctx.strokeStyle = isFullyIn ? '#FFFFFF' : color;
        this.ctx.lineWidth = isFullyIn ? 3 : 1;
        this.ctx.setLineDash(isFullyIn ? [] : [5, 5]);
        this.ctx.strokeRect(left, top, right - left, bottom - top);
        this.ctx.setLineDash([]);

        // 绘制中心点
        this.ctx.fillStyle = isFullyIn ? '#FFFFFF' : color;
        this.ctx.beginPath();
        this.ctx.arc(centerX, centerY, 4, 0, Math.PI * 2);
        this.ctx.fill();

        // 绘制调试文字
        this.ctx.font = '12px Arial';
        this.ctx.textAlign = 'left';
        
        const isRatioReached = box.ratio > handRatioThreshold;
        const ratioColor = isRatioReached ? '#00FF00' : '#FF0000';
        
        const label_diag = `Diagonal: ${box.diagonal.toFixed(3)}`;
        const label_shoulder = `Shoulder: ${shoulderDist.toFixed(3)}`;
        const label_ratio = `Ratio: ${box.ratio.toFixed(1)} (Thresh: ${handRatioThreshold.toFixed(2)})`;
        const label_in = isFullyIn ? "IN ZONE: YES" : "IN ZONE: NO";

        this.ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
        this.ctx.fillText(label_diag, left, top - 60);
        this.ctx.fillText(label_shoulder, left, top - 45);
        
        this.ctx.fillStyle = isFullyIn ? '#00FFFF' : '#FF00FF';
        this.ctx.fillText(label_in, left, top - 30);

        this.ctx.fillStyle = ratioColor;
        this.ctx.font = 'bold 12px Arial';
        this.ctx.fillText(label_ratio, left, top - 15);
    }

    /**
     * 绘制手部所有关键点
     */
    drawHandLandmarks(landmarks) {
        this.ctx.fillStyle = '#00FFFF';
        for (const lm of landmarks) {
            if (lm.visibility > 0.5) {
                this.ctx.beginPath();
                this.ctx.arc(lm.x, lm.y, 3, 0, 2 * Math.PI);
                this.ctx.fill();
            }
        }
    }

    /**
     * 绘制顶部状态大字 (原本的状态，现在改为显示速度)
     */
    drawTopStatus(treadmill, w, h) {
        const text = `${treadmill.speed.toFixed(1)} km/h`;
        
        // 绘制半透明背景条
        this.ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
        this.ctx.fillRect(w/2 - 150, 10, 300, 60);

        this.ctx.font = 'bold 46px Arial'; // 适当放大字号
        this.ctx.fillStyle = '#00FFFF'; // 使用统一的颜色
        this.ctx.textAlign = 'center';
        this.ctx.fillText(text, w / 2, 55);
    }

    /**
     * 绘制语音控制状态及识别结果
     */
    drawVoiceStatus(isActive, voiceStatus, w, h) {
        // 检查麦克风是否可用
        const voiceEnabled = (typeof window.deviceStatus !== 'undefined') ? window.deviceStatus.voiceEnabled : true;
        
        if (!voiceEnabled) {
            // 显示麦克风不可用的警告
            const warningText = "⚠️ 麦克风未检测 (语音识别已禁用)";
            this.ctx.font = 'bold 18px Arial';
            this.ctx.fillStyle = '#FF9900';
            this.ctx.textAlign = 'center';
            this.ctx.fillText(warningText, w / 2, 130);
            return;
        }
        
        const stateMap = {
            'idle': '空闲',
            'listening': '监听中',
            'speaking': '说话中',
            'recognized': '已识别'
        };
        // 如果手已放下，但状态仍在 speaking 或 listening（等待结果），仍显示激活状态
        const shouldShowActive = isActive || (voiceStatus.state === 'speaking' || voiceStatus.state === 'listening');
        const statusText = shouldShowActive ? `语音控制: ${stateMap[voiceStatus.state] || voiceStatus.state}` : "语音控制：休眠 ，请抬手";
        const color = shouldShowActive ? "#00FF00" : "rgba(255, 255, 255, 0.5)";
        
        // 绘制状态文字
        this.ctx.font = 'bold 20px Arial';
        this.ctx.fillStyle = color;
        this.ctx.textAlign = 'center';
        this.ctx.fillText(statusText, w / 2, 130);

        // 如果有识别到的文本，在下方绘制
        if (voiceStatus && voiceStatus.text) {
            this.ctx.font = '14px Arial';
            this.ctx.fillStyle = 'white';
            
            const { pinyin } = window.pinyinPro;
            const textPinyin = pinyin(voiceStatus.text, { toneType: 'none' }); // 不带声调
            
            // 拼接展示文本：原始文本 + [匹配指令]
            let displayText = `🎤 Voice: "${textPinyin}"`;
            if (voiceStatus.intent) {
                const intentPinyin = pinyin(voiceStatus.intent, { toneType: 'none' }); // 不带声调
                displayText += `  ➜  Cmd: [${intentPinyin}]`;
                this.ctx.fillStyle = '#00FFFF'; // 如果成功匹配指令，使用青色
            } else {
                displayText += `  ➜  Unknown Cmd`;
                this.ctx.fillStyle = '#FF9900'; // 未匹配使用橙色
            }
            
            // 绘制半透明黑色背景框以增加文字可读性
            const textWidth = this.ctx.measureText(displayText).width;
            this.ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
            this.ctx.fillRect(w / 2 - textWidth / 2 - 15, 145, textWidth + 30, 30);
            
            // 绘制文字
            this.ctx.fillStyle = voiceStatus.intent ? '#00FFFF' : '#FF9900';
            this.ctx.fillText(displayText, w / 2, 166);
        }
    }

    /**
     * 绘制状态文字 (底部栏)
     */
    drawStatus(treadmill, action, recognized_name, w, h) {
        let text = "匀速运行";
        let color = "#00FFFF";
        
        if (treadmill.speed <= 0) {
            text = "已停止";
            color = "#FF0000";
        } else if (treadmill.status === 'GRADUAL_STOPPING') {
            text = "正在停止...";
            color = "#FF8800";
        } else if (treadmill.status === 'ACCELERATING') {
            text = "正在加速...";
            color = "#00FF00";
        } else if (treadmill.status === 'DECELERATING') {
            text = "正在减速...";
            color = "#FFFF00";
        }

        this.ctx.font = 'bold 24px Arial';
        this.ctx.textAlign = 'left';
        this.ctx.fillStyle = color;
        this.ctx.fillText(`状态: ${text}`, 30, h - 60);

        if (recognized_name) {
            this.ctx.font = 'bold 30px Arial';
            this.ctx.fillStyle = '#00FF00';
            this.ctx.textAlign = 'center';
            this.ctx.fillText(`当前用户: ${recognized_name}`, w / 2, h - 60);
        }

        this.ctx.font = '14px Arial';
        this.ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
        this.ctx.textAlign = 'center';
        this.ctx.fillText("指南: 手掌伸入左上/右上感应区并停留至进度环满 | 交叉手腕紧急停止", w / 2, h - 20);
    }

    updateSkeleton(landmarks, mapPoint) {
        if (!landmarks) { 
            this.skeleton = null; 
            this.headPoints = null;
            return; 
        }
        
        // 头部关键点 (0-10)
        this.headPoints = [];
        for (let i = 0; i <= 10; i++) {
            if (landmarks[i].visibility > 0.5) {
                this.headPoints.push(mapPoint(landmarks[i]));
            }
        }

        const connections = [
            [11, 12], [11, 13], [13, 15], [12, 14], [14, 16], // 上肢
            [11, 23], [12, 24], [23, 24], // 躯干
            [23, 25], [25, 27], [24, 26], [26, 28] // 下肢
        ];
        this.skeleton = connections.map(([i, j]) => {
            if (landmarks[i].visibility > 0.5 && landmarks[j].visibility > 0.5) return [mapPoint(landmarks[i]), mapPoint(landmarks[j])];
            return null;
        }).filter(conn => conn !== null);

        // 新增：鼻子到肩部中点的连接 (颈部)
        if (landmarks[0].visibility > 0.5 && landmarks[11].visibility > 0.5 && landmarks[12].visibility > 0.5) {
            const nose = mapPoint(landmarks[0]);
            const midShoulder = mapPoint({
                x: (landmarks[11].x + landmarks[12].x) / 2,
                y: (landmarks[11].y + landmarks[12].y) / 2
            });
            this.skeleton.push([nose, midShoulder]);
        }
    }

    drawSkeleton() {
        if (!this.skeleton) return;
        this.ctx.strokeStyle = 'rgba(0, 255, 0, 0.5)';
        this.ctx.lineWidth = 2;
        for (const [p1, p2] of this.skeleton) {
            this.ctx.beginPath();
            this.ctx.moveTo(p1.x, p1.y);
            this.ctx.lineTo(p2.x, p2.y);
            this.ctx.stroke();
        }
    }

    /**
     * 绘制头部关键点
     */
    drawHeadLandmarks() {
        if (!this.headPoints) return;
        this.ctx.fillStyle = 'rgba(255, 255, 0, 0.8)'; // 黄色表示头部点
        for (const p of this.headPoints) {
            this.ctx.beginPath();
            this.ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
            this.ctx.fill();
        }
    }

    updateTrail(lwr, rwr, lel, rel) {
        this.trail.push({ type: 'WRIST', x: lwr.x, y: lwr.y }, { type: 'WRIST', x: rwr.x, y: rwr.y });
        if (this.trail.length > 20) this.trail.splice(0, 2);
    }

    drawTrail() {
        for (const p of this.trail) {
            this.ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
            this.ctx.beginPath();
            this.ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
            this.ctx.fill();
        }
    }
}

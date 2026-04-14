/**
 * 动作姿态处理器 (gesture.js)
 * 基于 MediaPipe Pose 关键点识别特定的区域手势（加速区、减速区）
 */

const ZONE_W_RATIO = 1/3;
const ZONE_H_RATIO = 2/3;   // 高度扩展为 2/3
const HAND_RELATIVE_RATIO_THRESHOLD = 0.1; // 手部对角线与肩宽的比例阈值
const STAY_TIME_MS = 500;    // 触发指令所需的停留时间 (ms)

const ZONE_STATUS = {
    NONE: 'NONE',
    ENTERING: 'ENTERING',
    ACTIVE: 'ACTIVE'
};

class GestureProcessor {
    constructor() {
        this.timers = {
            ACCELERATE: 0,
            DECELERATE: 0
        };
        this.zoneStates = {
            ACCELERATE: ZONE_STATUS.NONE,
            DECELERATE: ZONE_STATUS.NONE
        };
        this.last_frame_time = Date.now();
    }

    /**
     * 重置某个区域的触发状态
     */
    resetTrigger(type) {
        if (type === 'ACCELERATE') {
            this.zoneStates.ACCELERATE = ZONE_STATUS.NONE;
            this.timers.ACCELERATE = 0;
        }
        if (type === 'DECELERATE') {
            this.zoneStates.DECELERATE = ZONE_STATUS.NONE;
            this.timers.DECELERATE = 0;
        }
    }

    /**
     * 获取一组点的包围盒
     */
    getHandBox(points) {
        if (!points || points.length === 0) return null;
        let minX = 1, maxX = 0, minY = 1, maxY = 0;
        let visibleCount = 0;
        for (const p of points) {
            if (p.visibility > 0.5) {
                if (p.x < minX) minX = p.x;
                if (p.x > maxX) maxX = p.x;
                if (p.y < minY) minY = p.y;
                if (p.y > maxY) maxY = p.y;
                visibleCount++;
            }
        }
        if (visibleCount === 0) return null;
        const width = maxX - minX;
        const height = maxY - minY;
        const diagonal = Math.sqrt(width * width + height * height);
        return { 
            x_min: minX, x_max: maxX, y_min: minY, y_max: maxY, 
            area: width * height,
            diagonal: diagonal,
            ratio: 0 // 初始比例，后续在 detectAction 中根据肩宽计算
        };
    }

    /**
     * 检查包围盒是否完全在指定矩形区域内
     */
    isBoxInZone(box, zone) {
        if (!box) return false;
        return (
            box.x_min >= zone.x_min && box.x_max <= zone.x_max && 
            box.y_min >= zone.y_min && box.y_max <= zone.y_max
        );
    }

    /**
     * 获取一组点的中心点（不含手腕）
     */
    getHandCenter(points) {
        if (!points || points.length === 0) return null;
        let sumX = 0, sumY = 0, count = 0;
        for (const p of points) {
            if (p.visibility > 0.5) {
                sumX += p.x;
                sumY += p.y;
                count++;
            }
        }
        if (count === 0) return null;
        return { x: sumX / count, y: sumY / count };
    }

    /**
     * 核心识别逻辑
     */
    detectAction(landmarks, isCommandActive) {
        const result = {
            action: "NONE",
            boxes: { left: null, right: null },
            timers: { ACCELERATE: 0, DECELERATE: 0 },
            zoneStates: { ACCELERATE: this.zoneStates.ACCELERATE, DECELERATE: this.zoneStates.DECELERATE },
            threshold: STAY_TIME_MS,
            shoulderDist: 0, // 新增：肩宽距离，供 UI 显示
            handRatioThreshold: HAND_RELATIVE_RATIO_THRESHOLD, // 比例阈值
            voiceControlActive: false // 新增：语音控制激活状态
        };

        if (!landmarks) return result;

        // 定义区域 (MediaPipe 坐标系：0=左, 1=右)
        const decelZone = { x_min: 2/3, x_max: 1.0, y_min: 0.0, y_max: ZONE_H_RATIO };
        const accelZone = { x_min: 0.0, x_max: 1/3, y_min: 0.0, y_max: ZONE_H_RATIO };

        const now = Date.now();
        const deltaTime = now - this.last_frame_time;
        this.last_frame_time = now;

        const dist = (p1, p2) => Math.sqrt(Math.pow(p1.x - p2.x, 2) + Math.pow(p1.y - p2.y, 2));

        // 1. 计算肩宽，用于自适应手部大小判定
        const l_sh = landmarks[11];
        const r_sh = landmarks[12];
        let shoulder_dist = 0.2; // 默认值

        if (l_sh.visibility > 0.5 && r_sh.visibility > 0.5) {
            shoulder_dist = dist(l_sh, r_sh);
        }
        result.shoulderDist = shoulder_dist; // 存储到结果中

        // 2. 计算头部参考尺寸（左右耳距离）
        const head_size = dist(landmarks[7], landmarks[8]);

        // 3. 检查语音控制激活状态（仅在有麦克风时）
        const mouth_l = landmarks[9];
        const mouth_r = landmarks[10];
        const mouth_center = {
            x: (mouth_l.x + mouth_r.x) / 2,
            y: (mouth_l.y + mouth_r.y) / 2
        };

        // 仅使用手指端点计算中心，排除手腕(15,16)
        const l_fingers = [landmarks[17], landmarks[19], landmarks[21]];
        const r_fingers = [landmarks[18], landmarks[20], landmarks[22]];
        const l_hand_center = this.getHandCenter(l_fingers);
        const r_hand_center = this.getHandCenter(r_fingers);

        const VOICE_DIST_RATIO = 1.5; // 头部尺寸的 2 倍
        
        // 只有在全局设置允许语音的情况下才激活语音控制
        const voiceEnabled = (typeof window.deviceStatus !== 'undefined') ? window.deviceStatus.voiceEnabled : true;

        if (voiceEnabled && ((l_hand_center && dist(l_hand_center, mouth_center) < head_size * VOICE_DIST_RATIO) ||
            (r_hand_center && dist(r_hand_center, mouth_center) < head_size * VOICE_DIST_RATIO))) {
            result.voiceControlActive = true;
        } else {
            result.voiceControlActive = false;
        }

        // 提取核心关键点用于后续判断
        const l_wr = landmarks[15];
        const r_wr = landmarks[16];

        // 提取手部关键点（包含手腕，用于计算感应区的包围盒）
        const l_hand_points = [landmarks[15], landmarks[17], landmarks[19], landmarks[21]];
        const r_hand_points = [landmarks[16], landmarks[18], landmarks[20], landmarks[22]];

        // 计算包围盒并应用比例
        result.boxes.left = this.getHandBox(l_hand_points);
        if (result.boxes.left) {
            result.boxes.left.ratio = result.boxes.left.diagonal / shoulder_dist;
            result.boxes.left.isFullyInAccel = this.isBoxInZone(result.boxes.left, accelZone);
            result.boxes.left.isFullyInDecel = this.isBoxInZone(result.boxes.left, decelZone);
        }
        
        result.boxes.right = this.getHandBox(r_hand_points);
        if (result.boxes.right) {
            result.boxes.right.ratio = result.boxes.right.diagonal / shoulder_dist;
            result.boxes.right.isFullyInAccel = this.isBoxInZone(result.boxes.right, accelZone);
            result.boxes.right.isFullyInDecel = this.isBoxInZone(result.boxes.right, decelZone);
        }

        // 1. 紧急停止 (传统手势交叉手腕，优先级最高)
        const mouth_y = (landmarks[9].y + landmarks[10].y) / 2;
        if (l_wr.visibility > 0.5 && r_wr.visibility > 0.5) {
            if (l_wr.x < r_wr.x && l_wr.y > mouth_y && r_wr.y > mouth_y) {
                result.action = "STOP";
                this.zoneStates.ACCELERATE = ZONE_STATUS.NONE;
                this.zoneStates.DECELERATE = ZONE_STATUS.NONE;
                return result;
            }
        }

        // 2. 更新区域状态机
        const accel_hand_present = [result.boxes.left, result.boxes.right].some(box => 
            box && box.isFullyInAccel && box.ratio > result.handRatioThreshold
        );
        const decel_hand_present = [result.boxes.left, result.boxes.right].some(box => 
            box && box.isFullyInDecel && box.ratio > result.handRatioThreshold
        );

        // 更新加速区状态
        if (accel_hand_present) {
            if (this.zoneStates.ACCELERATE === ZONE_STATUS.NONE) {
                this.zoneStates.ACCELERATE = ZONE_STATUS.ENTERING;
                this.timers.ACCELERATE = 0;
            } else if (this.zoneStates.ACCELERATE === ZONE_STATUS.ENTERING) {
                this.timers.ACCELERATE += deltaTime;
                if (this.timers.ACCELERATE >= STAY_TIME_MS) {
                    this.zoneStates.ACCELERATE = ZONE_STATUS.ACTIVE;
                }
            }
        } else {
            this.zoneStates.ACCELERATE = ZONE_STATUS.NONE;
            this.timers.ACCELERATE = 0;
        }

        // 更新减速区状态
        if (decel_hand_present) {
            if (this.zoneStates.DECELERATE === ZONE_STATUS.NONE) {
                this.zoneStates.DECELERATE = ZONE_STATUS.ENTERING;
                this.timers.DECELERATE = 0;
            } else if (this.zoneStates.DECELERATE === ZONE_STATUS.ENTERING) {
                this.timers.DECELERATE += deltaTime;
                if (this.timers.DECELERATE >= STAY_TIME_MS) {
                    this.zoneStates.DECELERATE = ZONE_STATUS.ACTIVE;
                }
            }
        } else {
            this.zoneStates.DECELERATE = ZONE_STATUS.NONE;
            this.timers.DECELERATE = 0;
        }

        // 3. 判定指令动作
        if (this.zoneStates.ACCELERATE === ZONE_STATUS.ACTIVE && this.zoneStates.DECELERATE === ZONE_STATUS.ACTIVE) {
            result.action = "GRADUAL_STOP";
        } else if (this.zoneStates.ACCELERATE === ZONE_STATUS.ACTIVE && this.zoneStates.DECELERATE === ZONE_STATUS.NONE) {
            result.action = "ACCELERATE_TRIGGER";
        } else if (this.zoneStates.DECELERATE === ZONE_STATUS.ACTIVE && this.zoneStates.ACCELERATE === ZONE_STATUS.NONE) {
            result.action = "DECELERATE_TRIGGER";
        }

        result.timers.ACCELERATE = this.timers.ACCELERATE;
        result.timers.DECELERATE = this.timers.DECELERATE;
        result.zoneStates = { ACCELERATE: this.zoneStates.ACCELERATE, DECELERATE: this.zoneStates.DECELERATE };
        return result;
    }
}

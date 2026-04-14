/**
 * 设备检测模块 (device-detector.js)
 * 检测浏览器是否有可用的摄像头和麦克风设备
 */

class DeviceDetector {
    constructor() {
        this.hasCamera = false;
        this.hasMicrophone = false;
        this.isDetected = false;
        this.errorMessage = "";
    }

    /**
     * 执行设备检测
     * @returns {Promise<Object>} 返回 { hasCamera, hasMicrophone, isDetected, errorMessage }
     */
    async detect() {
        try {
            // 检查 APIs 是否可用
            if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
                this.errorMessage = "浏览器不支持媒体设备检测 API";
                this.isDetected = true;
                return this.getStatus();
            }

            // 列举所有设备
            let devices = await navigator.mediaDevices.enumerateDevices();
            
            // 检测摄像头和麦克风
            this.hasCamera = devices.some(device => device.kind === 'videoinput' && device.deviceId);
            this.hasMicrophone = devices.some(device => device.kind === 'audioinput' && device.deviceId);
            
            // 如果没有检测到摄像头，尝试请求权限
            if (!this.hasCamera) {
                console.log("[Device Detection] 未检测到摄像头，尝试请求权限...");
                try {
                    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
                    stream.getTracks().forEach(track => track.stop()); // 立即停止流
                    
                    // 重新列举设备
                    devices = await navigator.mediaDevices.enumerateDevices();
                    this.hasCamera = devices.some(device => device.kind === 'videoinput' && device.deviceId);
                    console.log(`[Device Detection] 权限请求后摄像头: ${this.hasCamera ? '✓' : '✗'}`);
                } catch (permErr) {
                    console.warn("[Device Detection] 摄像头权限被拒绝:", permErr);
                    this.hasCamera = false;
                }
            }
            
            // 如果没有检测到麦克风，尝试请求权限（可选）
            if (!this.hasMicrophone) {
                console.log("[Device Detection] 未检测到麦克风，尝试请求权限...");
                try {
                    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                    stream.getTracks().forEach(track => track.stop()); // 立即停止流
                    
                    // 重新列举设备
                    devices = await navigator.mediaDevices.enumerateDevices();
                    this.hasMicrophone = devices.some(device => device.kind === 'audioinput' && device.deviceId);
                    console.log(`[Device Detection] 权限请求后麦克风: ${this.hasMicrophone ? '✓' : '✗'}`);
                } catch (permErr) {
                    console.warn("[Device Detection] 麦克风权限被拒绝:", permErr);
                    this.hasMicrophone = false;
                }
            }
            
            this.isDetected = true;
            
            // 生成诊断信息
            console.log(`[Device Detection] 最终结果 - 摄像头: ${this.hasCamera ? '✓' : '✗'}, 麦克风: ${this.hasMicrophone ? '✓' : '✗'}`);
            console.log(`[Device List]`, devices);
            
        } catch (err) {
            console.error("[Device Detection Error]", err);
            this.errorMessage = `设备检测失败: ${err.message}`;
            this.isDetected = true;
        }
        
        return this.getStatus();
    }

    /**
     * 获取当前设备状态
     */
    getStatus() {
        return {
            hasCamera: this.hasCamera,
            hasMicrophone: this.hasMicrophone,
            isDetected: this.isDetected,
            errorMessage: this.errorMessage
        };
    }

    /**
     * 获取功能禁用原因的説明文本
     */
    getDisabledReason() {
        if (this.hasCamera && this.hasMicrophone) {
            return ""; // 都有
        } else if (this.hasCamera && !this.hasMicrophone) {
            return "未检测到麦克风，已禁用语音识别功能";
        } else if (!this.hasCamera && this.hasMicrophone) {
            return "未检测到摄像头，无法使用";
        } else {
            return "未检测到摄像头和麦克风，无法使用";
        }
    }
}

// 创建全局检测器实例
const deviceDetector = new DeviceDetector();

/**
 * 语音控制模块（浏览器最终稳定版）
 * ✅ 伪静音触发 result
 * ✅ 等待 result 再 cleanup
 * ✅ 无历史残留
 */

class VoiceController {
    constructor(onCommand) {
        this.onCommand = onCommand;

        // 常量定义
        this.SPEECH_THRESHOLD = 0.06;  // RMS 音量阈值，用于检测语音活动
        this.SPEECH_SILENCE_THRESHOLD = 0.03;  // 低音阈值，低于此值判定为可能无声
        this.SILENCE_DURATION_MS = 5000;  // 持续低音的时间阈值（毫秒），超过则判定为没有说话
        this.LOG_INTERVAL_MS = 500;  // RMS 日志输出间隔（毫秒）
        this.WAIT_RESULT_TIMEOUT_MS = 1000;  // 等待识别结果的超时时间（毫秒）
        this.MIN_DURATION_MS = 200;  // 最小激活持续时间（毫秒），低于此值忽略

        this.model = null;
        this.recognizer = null;

        this.audioContext = null;
        this.mediaStream = null;
        this.source = null;
        this.processor = null;

        this.isListening = false;
        this.isModelLoaded = false;

        this.startTime = 0;

        // 控制是否已经收到 result
        this.hasResult = false;
        this.lastPartialResult = ""; // 确保这里有初始化

        // 新增：跟踪手是否放下
        this.handLowered = false;
        this.noSpeechTimer = null;
        this.hasSpeech = false;  // 新增：跟踪是否有语音活动
        this.lastRmsLogTime = 0;  // 新增：RMS 输出时间戳
        this.lastSpeechTime = 0;  // 新增：最后一次检测到有效语音的时间
        this.speechStartTime = 0;  // 新增：记录有声音开始的时间，用于计算 ASR 消耗时长
        this.asrDuration = 0;  // 新增：存储 ASR 消耗的时长（毫秒）

        // 状态机：idle -> listening -> speaking -> recognized -> (new speaking or stop)
        this.state = 'idle';

        this.init();
    }

    async init() {
        if (!window.Vosk) {
            console.error("Vosk 未加载");
            return;
        }

        try {
            console.log("⏳ 加载模型...");
            this.model = await Vosk.createModel("models/vosk-model-small-cn-repacked.tar.gz");
            this.isModelLoaded = true;
            console.log("✅ 模型加载完成");
        } catch (e) {
            console.error("❌ 模型加载失败", e);
        }
    }

    createRecognizer(sampleRate) {
        if (this.recognizer) {
            try { this.recognizer.remove(); } catch(e) {}
        }

        this.recognizer = new this.model.KaldiRecognizer(sampleRate);

        this.hasResult = false;
        this.lastPartialResult = "";

        // ✅ 唯一结果出口
        this.recognizer.on("result", (msg) => {
            const text = msg.result.text;
            if (text && text.trim()) {
                console.log("🎤 Final:", text);
                this.hasResult = true;
                this.lastPartialResult = ""; // 清空
                
                // 计算 ASR 消耗时长
                if (this.speechStartTime > 0) {
                    this.asrDuration = (Date.now() - this.speechStartTime) / 1000;
                    console.log(`⏱️  ASR 消耗时长: ${this.asrDuration.toFixed(2)}s`);
                } else {
                    this.asrDuration = 0;
                }
                
                this.hasSpeech = false;  // 重置语音活动标志
                this.state = 'recognized';  // 进入已识别状态

                if (this.noSpeechTimer) {
                    clearTimeout(this.noSpeechTimer);
                    this.noSpeechTimer = null;
                }

                this.processTranscript(text.replace(/\s+/g, ""));

                if (this.handLowered) {
                    console.log("🛑 已放下手，结果处理完成，进入休眠");
                    this.cleanup();
                } else {
                    console.log("✅ 已识别结果，等待放下手后休眠");
                }
            }
        });
        
        // ✅ 监听部分结果
        this.recognizer.on("partialResult", (msg) => {
            const partial = msg.result.partial;
            if (partial && partial.trim()) {
                console.log("🎤 Partial:", partial);
                this.lastPartialResult = partial;
            }
        });

        // ✅ 监听错误
        this.recognizer.on("error", (err) => {
            console.error("🎤 Recognizer error:", err);
            this.hasSpeech = false;  // 出错时重置语音活动标志
        });
    }

    async start() {
        if (!this.isModelLoaded || this.isListening) return;
        
        // 检查全局的麦克风可用性（由 main.js 设置）
        if (typeof window.deviceStatus !== 'undefined' && !window.deviceStatus.voiceEnabled) {
            console.warn("⚠️ 麦克风不可用，停止语音识别");
            return;
        }

        // 重置状态
        this.handLowered = false;
        this.hasResult = false;
        this.hasSpeech = false;  // 重置语音活动标志
        this.speechStartTime = 0;  // 重置 ASR 开始时间
        this.asrDuration = 0;  // 重置 ASR 消耗时长
        this.lastRmsLogTime = 0;  // 重置 RMS 输出时间戳
        this.lastSpeechTime = Date.now();  // 重置最后语音时间
        this.state = 'listening';  // 进入监听状态
        if (this.noSpeechTimer) {
            clearTimeout(this.noSpeechTimer);
            this.noSpeechTimer = null;
        }

        try {
            this.mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(err => {
                console.error("麦克风请求失败:", err);
                throw err;
            });

            this.audioContext = new (window.AudioContext || window.webkitAudioContext)();

            this.createRecognizer(this.audioContext.sampleRate);

            this.source = this.audioContext.createMediaStreamSource(this.mediaStream);
            this.processor = this.audioContext.createScriptProcessor(4096, 1, 1);

            this.processor.onaudioprocess = (e) => {
                if (!this.isListening) return;

                try {
                    this.recognizer.acceptWaveform(e.inputBuffer);

                    // 计算音频音量，如果有声音，标记为有语音活动
                    const buffer = e.inputBuffer.getChannelData(0);
                    let sum = 0;
                    for (let i = 0; i < buffer.length; i++) {
                        sum += buffer[i] * buffer[i];
                    }
                    const rms = Math.sqrt(sum / buffer.length);
                    const now = Date.now();
                    if (now - this.lastRmsLogTime > this.LOG_INTERVAL_MS) {
                        console.log("RMS:", rms);
                        console.log("hasSpeech:", this.hasSpeech);
                        console.log("hasResult:", this.hasResult);
                        this.lastRmsLogTime = now;
                    }
                    if (rms > this.SPEECH_THRESHOLD) {  // 音量阈值，可调整
                        this.lastSpeechTime = now;  // 更新最后有效语音时间
                        if (this.state === 'listening') {
                            this.state = 'speaking';
                            // hasSpeech 从 false 变为 true，记录开始时间
                            if (!this.hasSpeech) {
                                this.speechStartTime = now;
                                console.log("🎤 有声音开始，记录 ASR 开始时间");
                            }
                            this.hasSpeech = true;
                        } else if (this.state === 'recognized') {
                            // 检测到新声音，开始新一轮识别
                            this.state = 'speaking';
                            // 新的声音周期，重置开始时间
                            this.speechStartTime = now;
                            this.hasSpeech = true;
                            this.hasResult = false;  // 重置结果状态
                            this.asrDuration = 0;  // 重置时长
                            console.log("🔄 检测到新声音，重置 ASR 计时，等待新结果...");
                        }
                    } else if (this.state === 'speaking' && rms <= this.SPEECH_SILENCE_THRESHOLD) {
                        // 在 speaking 状态下，如果连续低音超过阈值时间，判定为无说话
                        if (now - this.lastSpeechTime > this.SILENCE_DURATION_MS) {
                            console.log("🔄 持续低音超过", this.SILENCE_DURATION_MS, "ms，重置为 listening 状态");
                            this.state = 'listening';
                            this.hasSpeech = false;
                            this.speechStartTime = 0;  // 清零计时
                            this.asrDuration = 0;  // 清零时长
                            this.lastSpeechTime = now;  // 重置时间
                        }
                    }
                } catch (err) {
                    console.error("acceptWaveform error:", err);
                }
            };

            this.source.connect(this.processor);
            this.processor.connect(this.audioContext.destination);

            this.isListening = true;
            this.startTime = Date.now();

            console.log("🎙️ 开始监听");

        } catch (e) {
            console.error("麦克风失败:", e);
        }
    }

    stop() {
        if (!this.isListening) return;

        this.handLowered = true;

        const duration = Date.now() - this.startTime;

        if (duration < this.MIN_DURATION_MS) {
            console.log("⚠️ 太短忽略");
            this.cleanup();
            return;
        }

        if (this.state === 'recognized') {
            console.log("🛑 停止监听并休眠");
            this.cleanup();
        } else if (this.state === 'speaking') {
            // 有语音活动但无结果，等待最终结果
            console.log("⏳ 有语音在处理，等待结果...");
            if (this.noSpeechTimer) {
                clearTimeout(this.noSpeechTimer);
            }
            this.noSpeechTimer = setTimeout(() => {
                if (this.hasResult) return;
                console.log("⏳ 等待超时，强制进入休眠");
                this.cleanup();
            }, this.WAIT_RESULT_TIMEOUT_MS);
        } else {
            // listening 或其他状态，静默状态，立即停止
            console.log("🛑 静默状态，立即进入休眠");
            this.cleanup();
        }
    }

    cleanup() {
        this.isListening = false;  // 确保状态重置
        this.state = 'idle';  // 重置为 idle 状态

        if (this.noSpeechTimer) {
            clearTimeout(this.noSpeechTimer);
            this.noSpeechTimer = null;
        }

        if (this.processor) {
            this.processor.disconnect();
            this.processor = null;
        }

        if (this.source) {
            this.source.disconnect();
            this.source = null;
        }

        if (this.audioContext) {
            this.audioContext.close();
            this.audioContext = null;
        }

        if (this.mediaStream) {
            this.mediaStream.getTracks().forEach(t => t.stop());
            this.mediaStream = null;
        }

        if (this.recognizer) {
            try { this.recognizer.remove(); } catch(e) {}
            this.recognizer = null;
        }
        
        // 清理缓存
        this.lastPartialResult = "";
        this.hasSpeech = false;  // 重置语音活动标志
        this.speechStartTime = 0;  // 重置 ASR 开始时间
        this.asrDuration = 0;  // 重置 ASR 消耗时长
        this.lastSpeechTime = 0;  // 重置最后语音时间
    }

    processTranscript(text) {
        const { pinyin } = window.pinyinPro;

        const commands = {
            "开始": ["开始", "启动"],
            "停止": ["停止", "停"],
            "加速": ["加速", "快一点", "快点"],
            "减速": ["减速", "慢一点", "慢点"]
        };

        const textPinyin = pinyin(text, { toneType: 'none', type: 'array' }).join('');

        let matched = null;

        for (const [intent, kws] of Object.entries(commands)) {
            for (const kw of kws) {
                if (text.includes(kw)) {
                    matched = intent;
                    break;
                }

                const kwPy = pinyin(kw, { toneType: 'none', type: 'array' }).join('');
                if (textPinyin.includes(kwPy)) {
                    matched = intent;
                }
            }
        }

        // 追加 ASR 消耗时长信息到显示文本
        let displayText = text;
        if (this.asrDuration > 0) {
            displayText = `${text} (耗时: ${this.asrDuration.toFixed(2)}s)`;
            console.log(`✅ 识别结果: ${displayText}`);
        }

        if (matched) {
            console.log("🔥 命令:", matched);
        } else {
            console.log("❓ 未匹配:", text);
        }

        this.onCommand(matched, displayText);
    }
}

window.VoiceController = VoiceController;
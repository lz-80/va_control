from flask import Flask, send_from_directory, request, jsonify
import os
import base64
import json
from datetime import datetime
from waitress import serve

# 初始化 Flask 应用，指定静态文件目录为 'web'
app = Flask(__name__, static_folder="web")

# 人脸数据库目录
FACES_DIR = "faces"
if not os.path.exists(FACES_DIR):
    os.makedirs(FACES_DIR)


@app.route("/api/faces")
def list_faces():
    """获取所有已知人脸的列表，供前端 face-api.js 初始化特征库"""
    face_list = []
    if os.path.exists(FACES_DIR):
        for entry in os.listdir(FACES_DIR):
            full_path = os.path.join(FACES_DIR, entry)
            # 处理文件夹结构 (faces/Name/image.jpg)
            if os.path.isdir(full_path):
                person_name = entry
                for f in os.listdir(full_path):
                    if f.lower().endswith((".png", ".jpg", ".jpeg")):
                        face_list.append(
                            {"name": person_name, "url": f"/faces/{person_name}/{f}"}
                        )
            # 处理扁平结构 (faces/Name.jpg)
            elif os.path.isfile(full_path) and entry.lower().endswith(
                (".png", ".jpg", ".jpeg")
            ):
                person_name = os.path.splitext(entry)[0]
                face_list.append({"name": person_name, "url": f"/faces/{entry}"})
    return jsonify(face_list)


@app.route("/faces/<path:filename>")
def serve_face_image(filename):
    """提供人脸图片的静态资源访问"""
    return send_from_directory(FACES_DIR, filename)


@app.route("/api/register", methods=["POST"])
def register_face():
    """注册新发现的未知面孔（自动拍照录入）"""
    data = request.json
    if not data or "image" not in data:
        return jsonify({"error": "No image data"}), 400

    try:
        # 解码 base64 图片数据
        image_b64 = (
            data["image"].split(",")[1] if "," in data["image"] else data["image"]
        )
        img_data = base64.b64decode(image_b64)
    except Exception as e:
        return jsonify({"error": "Invalid image data"}), 400

    # 如果没有提供名字，则按时间戳自动生成
    name = data.get("name") or f"User_{datetime.now().strftime('%m%d_%H%M%S')}"
    new_dir = os.path.join(FACES_DIR, name)
    if not os.path.exists(new_dir):
        os.makedirs(new_dir)

    # 保存截取的人脸图片，使用时间戳命名以支持多张参考图
    filename = f"{datetime.now().strftime('%H%M%S')}.jpg"
    filepath = os.path.join(new_dir, filename)

    # 直接将二进制数据写入文件，无需使用 cv2
    with open(filepath, "wb") as f:
        f.write(img_data)

    print(f"[{datetime.now().strftime('%H:%M:%S')}] 图片已保存到 {name}: {filename}")

    return jsonify({"name": name})


@app.route("/")
def index():
    """主页路由，返回 index.html"""
    return send_from_directory(app.static_folder, "index.html")


@app.route("/status")
def status():
    """健康检查接口"""
    return jsonify({"status": "Ready"})


@app.route("/recognize", methods=["POST"])
def recognize():
    """旧的人脸识别接口（已弃用），现在识别逻辑已完全迁移到前端"""
    return jsonify({"error": "Deprecated. Use frontend recognition."}), 410


@app.route("/<path:path>")
def static_proxy(path):
    """通用静态文件代理"""
    full_path = os.path.join(app.static_folder, path)
    if os.path.isdir(full_path):
        return jsonify({"error": "Cannot serve directory"}), 403
    
    return send_from_directory(app.static_folder, path)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    # 是否启用 SSL (HTTPS)，公网访问摄像头必须使用 HTTPS
    parser.add_argument(
        "--ssl", action="store_true", help="Run with self-signed SSL (HTTPS)"
    )
    parser.add_argument("--port", type=int, default=6003)
    args = parser.parse_args()

    port = args.port
    print(f"服务器正在启动...")
    print(f" - 本地访问: http://localhost:{port}")
    print(f" - 公网访问: http://119.91.45.199:{port}")

    run_args = {"host": "0.0.0.0", "port": port, "debug": False, "threaded": True}
    if args.ssl:
        # 使用自签名证书运行 HTTPS 模式
        # 注意: 需要安装 'pip install pyopenssl'
        print("\n[HTTPS 模式] 正在使用自签名证书。")
        try:
            import OpenSSL

            run_args["ssl_context"] = "adhoc"
        except ImportError:
            print("错误: 未检测到 pyopenssl。请运行: pip install pyopenssl")
            print("回退到 HTTP 模式...")
    else:
        # HTTP 模式提醒
        print("\n[HTTP 模式] 重要提示：公网 IP 访问摄像头必须使用 HTTPS。")
        print("本地测试建议使用 SSH 隧道: ssh -L 6002:localhost:6002 user@server_ip")
        print("或者带上 --ssl 参数运行（需安装 pyopenssl）。")

    # 提示用户使用生产级服务器
    print(
        "\n[运行建议] 检测到您在云服务器部署，如果出现请求卡死，建议使用生产级 WSGI 服务器。"
    )
    print("Ubuntu 推荐安装: pip install waitress")
    print("运行方式: waitress-serve --listen=0.0.0.0:6003 mmi_server:app")
    print(
        "后台运行示例: nohup waitress-serve --listen=0.0.0.0:6002 mmi_server:app > out.log 2>&1 &"
    )
    print("代码内运行: serve(app, host='0.0.0.0', port=6003)")
    print("-" * 50)

    app.run(**run_args)
    # serve(app, host="127.0.0.1", port=6002)
    # serve(app, host=run_args["host"], port=run_args["port"])

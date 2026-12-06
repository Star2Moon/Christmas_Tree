#!/bin/bash
cd "$(dirname "$0")"

echo "========================================================"
echo "  Happy New Year - 3D 新年光影礼盒 一键启动"
echo "========================================================"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[提示] 未检测到 Node.js，请先前往 https://nodejs.org 安装 LTS 版本后再双击运行。"
  read -p "按回车键退出..."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[1/3] 首次运行，正在安装依赖（请保持联网，约需 1-2 分钟）..."
  npm install || { echo "[错误] 依赖安装失败，请检查网络后重试。"; read -p "按回车键退出..."; exit 1; }
fi

echo "[2/3] 正在扫描 public/photos 与 public/music 并构建专属新年礼盒..."
npm run build || { echo "[错误] 构建失败，请查看上方报错信息。"; read -p "按回车键退出..."; exit 1; }

echo "[3/3] 启动成功！即将自动打开浏览器（关闭本窗口即可退出）..."
echo "访问地址：http://localhost:3000"
echo ""
npx vite preview --port 3000 --host 127.0.0.1 --open

#!/bin/bash
cd "$(dirname "$0")"

echo "========================================================"
echo "  Happy New Year - 一键打包独立静态成品 (dist)"
echo "========================================================"
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[提示] 未检测到 Node.js，请先前往 https://nodejs.org 安装 LTS 版本。"
  read -p "按回车键退出..."
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[1/2] 首次打包，正在安装依赖..."
  npm install || { echo "[错误] 依赖安装失败。"; read -p "按回车键退出..."; exit 1; }
fi

echo "[2/2] 正在将你的照片与音乐一并打包到 dist 文件夹..."
npm run build || { echo "[错误] 打包失败。"; read -p "按回车键退出..."; exit 1; }

echo ""
echo "打包完成！所有照片、音乐与程序均已整合在 dist 文件夹中。"
echo "你可以直接把 dist 文件夹拖到 Netlify Drop / Vercel / Cloudflare Pages 生成永久访问链接。"
echo ""
read -p "按回车键退出..."

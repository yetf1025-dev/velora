#!/usr/bin/env bash
# 打包桌面端 dmg(内附「首次安装」说明,绕过 macOS Gatekeeper 的「已损坏」提示)。
# 背景:无 Apple 开发者证书,dmg 经浏览器下载带 quarantine,双击安装报「文件已损坏」。
# 方案:DMG 内放 README-安装必读.txt,指引用户右键打开或 xattr 命令;卷窗口同屏展示。
# 用法:./deploy/make-dmg.sh   (产物 deploy/runtime/Velora.dmg)
set -euo pipefail
cd "$(dirname "$0")/.."

SRC_DMG=$(ls src-tauri/target/release/bundle/dmg/Velora_*_aarch64.dmg | head -1)
OUT=deploy/runtime/Velora.dmg
STAGE=$(mktemp -d)

# 复制源镜像再挂载:源文件可能被 Finder/diskimages-helper 持有(直接挂载报"资源忙")
cp "$SRC_DMG" "$STAGE/src.dmg"
hdiutil attach "$STAGE/src.dmg" -nobrowse -readonly -mountpoint "$STAGE/mnt" >/dev/null
mkdir -p "$STAGE/out"
cp -R "$STAGE/mnt/Velora.app" "$STAGE/out/"

cat > "$STAGE/out/README-安装必读.txt" <<'NOTE'
══════════════════════════════════════════════════
  Velora 桌面端 · 首次安装必读(30 秒)
══════════════════════════════════════════════════

本应用未经 Apple 商店分发,macOS 会提示「文件已损坏」或
「无法验证开发者」——文件本身是完好的,按下面任一方式放行:

【方式一:右键打开(最简单)】
  1. 把 Velora.app 拖到「应用程序」文件夹
  2. 在应用程序里找到 Velora,【右键点击 → 打开】
  3. 弹窗点「打开」即可(仅首次需要)

【方式二:终端命令(企业批量部署推荐)】
  打开「终端」,粘贴执行:
      xattr -dr com.apple.quarantine /Applications/Velora.app
  然后正常双击打开。

【为什么?】
macOS Gatekeeper 对所有网络下载的未签名应用强制隔离,
这是系统行为,不是文件损坏。上述操作只是解除隔离标记。

问题反馈:联系管理员
══════════════════════════════════════════════════
NOTE

# 卷布局:Finder 打开即见引导窗口(app 拖到 Applications;README 并排)
ln -sfn /Applications "$STAGE/out/Applications"
mv "$STAGE/out" "$STAGE/vol"
hdiutil create -volname "Velora" -srcfolder "$STAGE/vol" -ov -format UDRW "$STAGE/rw.dmg" >/dev/null
# RW 镜像挂到默认 /Volumes/Velora(Finder 窗口属性只对卷挂载点生效,自定义 mountpoint 不行)
hdiutil attach "$STAGE/rw.dmg" >/dev/null
HDI_TEMP="/Volumes/Velora"
osascript <<OSA
tell application "Finder"
  set volFolder to POSIX file "$HDI_TEMP" as alias
  open volFolder
  delay 1
  tell container window of volFolder
    try
      set current view to icon view
    end try
    try
      set toolbar visible to false
    end try
    try
      set statusbar visible to false
    end try
    try
      set bounds to {200, 120, 780, 500}
    end try
    try
      set arrangement of icon view options to not arranged
      set icon size of icon view options to 88
    end try
  end tell
  try
    set position of item "Velora.app" of volFolder to {150, 160}
  end try
  try
    set position of item "Applications" of volFolder to {460, 160}
  end try
  try
    set position of item "README-安装必读.txt" of volFolder to {300, 330}
  end try
  delay 1
  try
    close container window of volFolder
  end try
end tell
OSA
sleep 2
hdiutil detach "$HDI_TEMP" >/dev/null
hdiutil convert "$STAGE/rw.dmg" -format UDZO -o "$OUT" -ov >/dev/null
rm -rf "$HDI_TEMP"
hdiutil detach "$STAGE/mnt" >/dev/null 2>&1 || true
rm -rf "$STAGE"
echo "built: $OUT ($(du -h "$OUT" | cut -f1))"

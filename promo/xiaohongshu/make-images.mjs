import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'

const ROOT = '/home/ba4rnj/桌面/ShareWork/3PI desk for Claude code'
const SRC = path.join(ROOT, 'docs/screenshots')
const OUT = path.join(ROOT, 'promo/xiaohongshu/images')

const W = 1080
const H = 1440
const SCREEN_W = 1000
const SCREEN_H = 652

const COLORS = {
  bg: '#F7F1E7',
  ink: '#2F2823',
  muted: '#74685D',
  faint: '#A69A8C',
  accent: '#D86443',
  accentSoft: '#F2D9CC',
  card: '#FFFFFF',
  border: '#E7DAC8',
  footer: '#8D8174'
}

const cards = [
  {
    file: '01-cover.png',
    screenshot: '01-welcome.png',
    kicker: '3PI DESK × CLAUDE CODE',
    title: ['桌面版 Claude Code', '接第三方 API'],
    subtitle: 'DeepSeek · Kimi · GLM · MiniMax · Ollama · 自定义',
    bullets: [
      '不用改环境变量，不用手写 JSON',
      '底层仍是官方 Claude Agent SDK / Claude Code CLI'
    ],
    cover: true
  },
  {
    file: '02-api.png',
    screenshot: '07-settings-api.png',
    kicker: '01 / 核心功能',
    title: ['第三方 API', '填完就能用'],
    subtitle: 'DeepSeek · Kimi · GLM · MiniMax · Ollama · 自定义',
    bullets: [
      '选预设 → Base URL + Token → 测试并拉模型',
      '自动写入 ~/.claude/settings.json',
      '默认 OpenCode Go / deepseek-v4.1-flash'
    ]
  },
  {
    file: '03-detail.png',
    screenshot: '03-chat-detail.png',
    kicker: '02 / 不是套壳',
    title: ['不是套壳聊天', '底层还是 Claude Code'],
    subtitle: '官方 Claude Agent SDK / CLI · 流式回复 · 工具卡片',
    bullets: [
      '思考过程、工具调用、文件改动都看得见',
      'Bash、编辑、diff、搜索、子代理、待办都有卡片',
      '换的是 API，工作流还是 Claude Code'
    ]
  },
  {
    file: '04-compact.png',
    screenshot: '04-chat-compact.png',
    kicker: '03 / 简洁模式',
    title: ['一键折叠', '只看对话正文'],
    subtitle: '简洁 / 详细，输入框下方直接切',
    bullets: [
      '思考过程、工具卡片、提示信息全部收起',
      '长对话不再被大段过程刷屏',
      '需要排查时再切回详细模式'
    ]
  },
  {
    file: '05-user-view.png',
    screenshot: '05-user-only.png',
    kicker: '04 / 用户视图',
    title: ['长对话，只看', '自己说过的话'],
    subtitle: '用户 / 全部 一键切换',
    bullets: [
      '点任意一条，跳回完整对话里的位置',
      '模型继续回复，也不会把你拽回底部',
      '消息可原地编辑或撤回，不新开分支'
    ]
  },
  {
    file: '06-attachments.png',
    screenshot: '02-attachments.png',
    kicker: '05 / 附件',
    title: ['图片、PDF、代码', '拖进来就能问'],
    subtitle: '附件独立成栏，可多选、拖拽、粘贴',
    bullets: [
      '支持 PNG / JPEG / GIF / WebP / PDF / 代码 / CSV / SVG',
      '不支持的格式会直接告诉你原因',
      '文本自动识别 UTF-8 / UTF-16 / GB18030'
    ]
  },
  {
    file: '07-download.png',
    screenshot: '01-welcome.png',
    kicker: '06 / 下载即用',
    title: ['不用另装 CLI', '下载就能开工'],
    subtitle: 'Linux · macOS · WSL2 / WSLg',
    bullets: [
      'GitHub Releases 选对应安装包',
      'macOS 未签名，首次右键 → 打开',
      'Windows 目前走 WSL2，不是原生 exe'
    ]
  }
]

function esc(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function baseSvg(card, index) {
  const cover = Boolean(card.cover)
  const titleSize = cover ? 72 : 62
  const titleLead = cover ? 92 : 84
  const firstTitleY = cover ? 174 : 164
  const subtitleY = cover ? 330 : 310
  const cardTop = cover ? 372 : 344
  const screenTop = cardTop + 8
  const bulletStart = cover ? 1112 : 1088
  const bulletLead = 54

  const titleLines = card.title
    .map((line, i) => `<text x="64" y="${firstTitleY + i * titleLead}" class="title">${esc(line)}</text>`)
    .join('')

  const bullets = card.bullets
    .map(
      (line, i) => `
      <circle cx="72" cy="${bulletStart + i * bulletLead - 9}" r="5" fill="${COLORS.accent}"/>
      <text x="96" y="${bulletStart + i * bulletLead}" class="bullet">${esc(line)}</text>`
    )
    .join('')

  return `
  <svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <style>
        .kicker { font-family: "Noto Sans CJK SC", sans-serif; font-size: 22px; font-weight: 700; letter-spacing: 4px; fill: ${COLORS.accent}; }
        .pager { font-family: "Noto Sans CJK SC", sans-serif; font-size: 21px; font-weight: 500; letter-spacing: 2px; fill: ${COLORS.faint}; }
        .title { font-family: "Noto Serif CJK SC", serif; font-size: ${titleSize}px; font-weight: 700; fill: ${COLORS.ink}; letter-spacing: 1px; }
        .subtitle { font-family: "Noto Sans CJK SC", sans-serif; font-size: 28px; font-weight: 500; fill: ${COLORS.muted}; letter-spacing: 0.5px; }
        .bullet { font-family: "Noto Sans CJK SC", sans-serif; font-size: 29px; font-weight: 500; fill: #463D35; }
        .footer { font-family: "Noto Sans CJK SC", sans-serif; font-size: 22px; font-weight: 500; fill: ${COLORS.footer}; letter-spacing: 0.5px; }
        .hint { font-family: "Noto Sans CJK SC", sans-serif; font-size: 27px; font-weight: 700; fill: ${COLORS.accent}; letter-spacing: 1px; }
      </style>
    </defs>

    <rect width="${W}" height="${H}" fill="${COLORS.bg}"/>
    <rect width="${W}" height="12" fill="${COLORS.accent}"/>
    <circle cx="1006" cy="92" r="170" fill="${COLORS.accentSoft}" opacity="0.22"/>
    <circle cx="1110" cy="58" r="86" fill="${COLORS.accent}" opacity="0.06"/>

    <text x="64" y="86" class="kicker">${esc(card.kicker)}</text>
    <text x="1016" y="86" text-anchor="end" class="pager">${String(index + 1).padStart(2, '0')} / ${String(cards.length).padStart(2, '0')}</text>

    ${titleLines}
    <text x="64" y="${subtitleY}" class="subtitle">${esc(card.subtitle)}</text>

    <rect x="32" y="${cardTop + 14}" width="1016" height="668" rx="26" fill="#7B604C" opacity="0.10"/>
    <rect x="32" y="${cardTop}" width="1016" height="668" rx="26" fill="${COLORS.card}" stroke="${COLORS.border}" stroke-width="2"/>

    ${bullets}
    ${cover ? '<text x="64" y="1252" class="hint">第 2 张：API 配置 →</text>' : ''}

    <line x1="64" y1="1292" x2="1016" y2="1292" stroke="${COLORS.border}" stroke-width="2"/>
    <text x="64" y="1342" class="footer">3PI Desk for Claude Code</text>
    <text x="1016" y="1342" text-anchor="end" class="footer">开源 · MIT</text>
  </svg>`
}

async function roundedScreenshot(file) {
  const input = path.join(SRC, file)
  const mask = Buffer.from(
    `<svg width="${SCREEN_W}" height="${SCREEN_H}" xmlns="http://www.w3.org/2000/svg"><rect width="${SCREEN_W}" height="${SCREEN_H}" rx="18" fill="#fff"/></svg>`
  )
  return sharp(input)
    .resize(SCREEN_W, SCREEN_H, { fit: 'cover' })
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer()
}

async function makeCard(card, index) {
  const cover = Boolean(card.cover)
  const cardTop = cover ? 372 : 344
  const screen = await roundedScreenshot(card.screenshot)
  const out = path.join(OUT, card.file)
  await sharp(Buffer.from(baseSvg(card, index)))
    .composite([{ input: screen, left: 40, top: cardTop + 8 }])
    .png({ compressionLevel: 9 })
    .toFile(out)
  console.log('wrote', out)
}

await mkdir(OUT, { recursive: true })
for (const [index, card] of cards.entries()) {
  await makeCard(card, index)
}

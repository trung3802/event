const fs = require('fs');
const path = require('path');

const SETTINGS_PATH = path.join(__dirname, '../../data/runtime-settings.json');

const DEFAULT_MEDIA = {
  company_logo: '/images/defaults/logo-gildan.svg',
  prize_1: '/images/defaults/prize-1-daicat.png',
  prize_2: '/images/defaults/prize-2-phuc.png',
  prize_3: '/images/defaults/prize-3-loc.png',
  prize_4_group: '/images/defaults/prize-4-tho.png',
  gift_noodle: '/images/defaults/gift-noodle.png',
  gift_rice: '/images/defaults/gift-rice.png',
  mascot: '/images/defaults/mascot-tet.svg',
  decor_top_left: '/images/decor/corner-blossom-left.svg',
  decor_top_right: '/images/decor/corner-blossom-right.svg',
  decor_bottom_left: '/images/stage/imperial-cloud.svg',
  decor_bottom_right: '/images/stage/imperial-cloud.svg',
  banner_cloud: '/images/stage/imperial-cloud.svg',
  wheel_halo: '/images/stage/dong-son-halo.svg',
  title_banner: '',
  stage_bg: '/images/stage/tet-gala-bg.jpg'
};

const DEFAULT_STAGE_UI = {
  bannerMode: 'default',         // 'default' (khung chữ Hoàng Gia) | 'image' (dùng ảnh title_banner)
  titleTop: 'Xuân rộn ràng',
  titleMain: 'LỘC NGẬP TRÀN',
  titleSub: 'Bốc thăm may mắn',
  autoAdvanceMajor: true,
  autoAdvanceDelaySec: 5,
  majorSpinMs: 6000,
  kkSpinMs: 4200,
  kkChestRevealDelayMs: 680,
  enableFireworks: true,
  enablePetals: true,
  enableSound: true,
  enableFloatingDecor: true,     // Xu vang / bao li xi / thoi vang bay quanh vong quay
  wheelShowPrizeIcons: false,    // Mặc định chỉ hiện chữ + hoa văn uốn lượn tinh xảo (có thể bật lại ảnh)
  mascotFrame: 'none',           // 'none' (anh trong suot) | 'gold_circle' (bo tron vien vang cho anh vuong)
  kkLayout: 'cards_2x5',
  kkShowGiftThumb: true,
  showStageSessionBadge: false,
  mcNotes: '• Ngày 19/01 (Xưởng): Quay Khuyến khích THỌ theo từng Quản đốc & Ca C1/C2 (10 người/lượt, random từng người Mỳ/Gạo).\n• Ngày 20/01 (Nhà hàng - NE): Chỉ quay 6 giải lớn (Ba -> Nhì -> Nhất), hệ thống tự động lên hạng giải.\n• Ngày 21/01 (Canteen): Quay Giải Ba (LỘC) -> tự động lên Nhì (PHÚC) -> lên Nhất (ĐẠI CÁT) cho PRO_A, PRO_B (2 ca) và CCD_IDL.'
};

const DEFAULT_SETTINGS = {
  kkGiftMode: 'PER_PERSON',
  blockKKFromBig: false,
  keepLastYearKKRatio: 0.30,
  randomSeed: 'TET-2027-OFFICIAL',
  poolFrozen: false,
  poolSnapshotHash: null,
  splitKKByShift: true,
  kkGiftCaps: [
    { name: 'Thùng mỳ Hảo Hảo', cap: 450 },
    { name: 'Gạo tẻ 5kg', cap: 560 }
  ],
  majorTargets: {
    PRO_A:   { 1: 2, 2: 3, 3: 5 },
    PRO_B:   { 1: 2, 2: 3, 3: 5 },
    CCD_IDL: { 1: 1, 2: 2, 3: 3 },
    NE:      { 1: 1, 2: 2, 3: 3 }
  },
  kkTargetsByManager: {
    PRO_B: { 'Mến': 122, 'Loan': 111, 'Bách': 115, 'Lan': 112 },
    PRO_A: { 'Khởi': 82, 'Trang': 96, 'Hoàng Loan': 70, 'Bình': 74, 'Vũ Nga': 87 }
  },
  kkTargetCCD: 140,
  media: { ...DEFAULT_MEDIA },
  mediaConfig: {},
  customStickers: [],
  stageUi: { ...DEFAULT_STAGE_UI }
};

const MANAGER_TO_GROUP = {
  'mến': 'PRO_B',
  'loan': 'PRO_B',
  'bách': 'PRO_B',
  'lan': 'PRO_B',
  'khởi': 'PRO_A',
  'trang': 'PRO_A',
  'hoàng loan': 'PRO_A',
  'bình': 'PRO_A',
  'vũ nga': 'PRO_A'
};

const PRIZE_META = {
  1: {
    code: 1,
    shortName: 'ĐẠI CÁT',
    name: 'Giải ĐẠI CÁT',
    bannerTitle: 'GIẢI ĐẠI CÁT',
    minSeniority: 8,
    gift: 'Cây nước nóng lạnh',
    subtitle: 'Cây nước nóng lạnh',
    batchSize: 1,
    totalOverview: 6
  },
  2: {
    code: 2,
    shortName: 'PHÚC',
    name: 'Giải PHÚC',
    bannerTitle: 'GIẢI PHÚC',
    minSeniority: 5,
    gift: 'Bộ bát 12 món',
    subtitle: 'Bộ bát 12 món',
    batchSize: 1,
    totalOverview: 10
  },
  3: {
    code: 3,
    shortName: 'LỘC',
    name: 'Giải LỘC',
    bannerTitle: 'GIẢI LỘC',
    minSeniority: 2,
    gift: 'Bình siêu tốc',
    subtitle: 'Bình siêu tốc',
    batchSize: 1,
    totalOverview: 16
  },
  4: {
    code: 4,
    shortName: 'THỌ',
    name: 'Giải THỌ',
    bannerTitle: 'GIẢI THỌ',
    minSeniority: 0,
    gift: null,
    subtitle: 'Mỳ tôm / Gạo',
    batchSize: 10,
    totalOverview: 1010
  }
};

function ensureSettingsFile() {
  const dir = path.dirname(SETTINGS_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(SETTINGS_PATH)) {
    fs.writeFileSync(SETTINGS_PATH, JSON.stringify(DEFAULT_SETTINGS, null, 2), 'utf8');
  }
}

function getSettings() {
  ensureSettingsFile();
  try {
    const raw = fs.readFileSync(SETTINGS_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      media: {
        ...DEFAULT_MEDIA,
        ...(parsed.media || {}),
        stage_bg: parsed.media?.stage_bg !== undefined ? parsed.media.stage_bg : DEFAULT_MEDIA.stage_bg
      },
      mediaConfig: (parsed.mediaConfig && typeof parsed.mediaConfig === 'object' && !Array.isArray(parsed.mediaConfig))
        ? parsed.mediaConfig
        : {},
      customStickers: Array.isArray(parsed.customStickers) ? parsed.customStickers : [],
      stageUi: { ...DEFAULT_STAGE_UI, ...(parsed.stageUi || {}) }
    };
  } catch {
    return {
      ...DEFAULT_SETTINGS,
      media: { ...DEFAULT_MEDIA },
      mediaConfig: {},
      customStickers: [],
      stageUi: { ...DEFAULT_STAGE_UI }
    };
  }
}

function saveSettings(partial) {
  const current = getSettings();
  const next = {
    ...current,
    ...partial,
    media: partial.media ? { ...current.media, ...partial.media } : current.media,
    mediaConfig: partial.mediaConfig ? { ...(current.mediaConfig || {}), ...partial.mediaConfig } : (current.mediaConfig || {}),
    customStickers: Array.isArray(partial.customStickers) ? partial.customStickers : current.customStickers,
    stageUi: partial.stageUi ? { ...current.stageUi, ...partial.stageUi } : current.stageUi
  };
  ensureSettingsFile();
  fs.writeFileSync(SETTINGS_PATH, JSON.stringify(next, null, 2), 'utf8');
  return next;
}

module.exports = {
  DEFAULT_MEDIA,
  DEFAULT_STAGE_UI,
  DEFAULT_SETTINGS,
  MANAGER_TO_GROUP,
  PRIZE_META,
  getSettings,
  saveSettings
};

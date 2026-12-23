// Where everything sits on the live scene, for a 1920x1080 canvas. Each camera spot moves the rest out of its way.
export const SIZES = { small: 0.6, medium: 0.75, large: 1 };
export const POSITIONS = ['none', 'top-left', 'top-right', 'bottom-left', 'bottom-right', 'bottom-center'];
export const FRAME = { w: 640, h: 404, pictureH: 360 }; // the rest of the height is the name plate

const PAGES = {
  Alerts: { page: 'alerts', w: 900, h: 320 },
  Chat: { page: 'chat', w: 440, h: 620 },
  Goals: { page: 'goals', w: 440, h: 200 },
  Poll: { page: 'poll', w: 440, h: 380 },
  'Latest events': { page: 'events', w: 900, h: 60 },
  Character: { page: 'marvin', w: 480, h: 150 },
  'Camera frame': { page: 'camera', w: FRAME.w, h: FRAME.h },
};

export function layout({ position = 'none', size = 'medium' } = {}) {
  const s = SIZES[size];
  const cw = FRAME.w * s;
  const ch = FRAME.h * s;
  const at = {
    Alerts: { x: 510, y: 60 },
    Chat: { x: 1450, y: 330 },
    Goals: { x: 30, y: 30 },
    Poll: { x: 30, y: 240 },
    'Latest events': { x: 30, y: 990 },
    Character: { x: 690, y: 820 },
  };
  const cam = {
    'top-left': { x: 30, y: 30 },
    'top-right': { x: 1890 - cw, y: 30 },
    'bottom-left': { x: 30, y: 1050 - ch },
    'bottom-right': { x: 1890 - cw, y: 1050 - ch },
    'bottom-center': { x: 960 - cw / 2, y: 1050 - ch },
  }[position];
  if (position === 'top-left') {
    at.Goals.y = 40 + ch;
    at.Chat.y = 440; // leaves room for alerts beside a large camera
    at.Poll.y = 250 + ch;
    at['Latest events'].x = 500;
    at.Alerts.x = Math.max(510, 40 + cw);
  }
  if (position === 'top-right') {
    at.Chat.y = 440;
    at.Alerts.x = Math.min(510, 1880 - cw - 900);
    if (at.Alerts.x < 480) at.Alerts.y = 250; // below the goals
    at.Poll.y = at.Alerts.y === 250 ? 590 : at.Poll.y;
  }
  if (position === 'bottom-left') at['Latest events'].x = 50 + cw;
  if (position === 'bottom-right') at.Chat.y = 20;
  if (position === 'bottom-center') {
    at['Latest events'].scale = 0.65;
    at.Character.x = 140;
  }
  if (cam) at['Camera frame'] = { ...cam, scale: s };
  return Object.fromEntries(Object.entries(at).map(([k, v]) => [k, { scale: 1, ...PAGES[k], ...v }]));
}

/** Crop a camera to 16:9 and fit it behind the frame. Keeps a mirrored camera mirrored. */
export function cameraTransform(current, box, W, H) {
  const { sourceWidth: sw, sourceHeight: sh, scaleX } = current;
  if (!sw || !sh) throw new Error("OBS isn't getting a picture from that camera. Turn it on, then try again.");
  const cropX = Math.max(0, Math.round((sw - (sh * 16) / 9) / 2));
  const cropY = Math.max(0, Math.round((sh - (sw * 9) / 16) / 2));
  const w = (FRAME.w * box.scale * W) / 1920;
  const h = (FRAME.pictureH * box.scale * H) / 1080;
  const flipped = scaleX < 0;
  return {
    positionX: (box.x * W) / 1920 + (flipped ? w : 0), positionY: (box.y * H) / 1080,
    scaleX: (flipped ? -1 : 1) * (w / (sw - 2 * cropX)), scaleY: h / (sh - 2 * cropY),
    cropLeft: cropX, cropRight: cropX, cropTop: cropY, cropBottom: cropY,
    rotation: 0, alignment: 5, boundsType: 'OBS_BOUNDS_NONE',
  };
}

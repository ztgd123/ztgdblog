export const PLATFORMS = Object.freeze(['PC', 'Switch', 'PS5', 'PS4', 'Xbox', '手机', 'GBA', '其他']);

export const PLATFORM_LABELS = Object.freeze({
  PC: 'PC',
  Switch: 'Switch',
  PS5: 'PS5',
  PS4: 'PS4',
  Xbox: 'Xbox',
  手机: '手机',
  GBA: 'GBA',
  其他: '其他'
});

export function platformLabel(value) {
  const key = String(value === null || value === undefined ? '' : value);
  return PLATFORM_LABELS[key] || key;
}

export default PLATFORMS;

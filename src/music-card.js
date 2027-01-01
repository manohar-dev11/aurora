import { createCanvas } from '@napi-rs/canvas';
import { getArtwork } from './artwork-cache.js';

export const auroraPurple = '#aa8bff';
const fonts = '"Segoe UI", Inter, Arial, sans-serif';
const white = '#f6f2ff';
const muted = '#bcb0cf';

function box(ctx, x, y, width, height, radius, fill) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function text(ctx, value, x, y, size, color, maxWidth, weight = 500) {
  ctx.font = `${weight} ${size}px ${fonts}`;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  const label = value.replace(/\s+/g, ' ').trim();
  if (ctx.measureText(label).width <= maxWidth) {
    ctx.fillText(label, x, y);
    return;
  }
  const chars = Array.from(label);
  while (chars.length && ctx.measureText(`${chars.join('')}…`).width > maxWidth) chars.pop();
  ctx.fillText(`${chars.join('').trimEnd()}…`, x, y);
}

function drawTitle(ctx, title) {
  const label = title.replace(/\s+/g, ' ').trim();
  const width = 682;
  ctx.font = `750 53px ${fonts}`;
  if (ctx.measureText(label).width <= width) {
    text(ctx, label, 468, 175, 53, white, width, 750);
    return false;
  }
  ctx.font = `750 48px ${fonts}`;
  const chars = Array.from(label);
  let count = 0;
  while (count < chars.length && ctx.measureText(chars.slice(0, count + 1).join('')).width <= width) count++;
  if (count === chars.length) {
    text(ctx, label, 468, 175, 48, white, width, 750);
    return false;
  }
  if (chars[count] !== ' ') {
    const boundary = chars.slice(0, count).lastIndexOf(' ');
    if (boundary >= count * 0.55) count = boundary;
  }
  text(ctx, chars.slice(0, count).join(''), 468, 151, 48, white, width, 750);
  text(ctx, chars.slice(count).join(''), 468, 202, 48, white, width, 750);
  return true;
}

function cover(ctx, image, x, y, size, radius, accent) {
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, radius);
  ctx.clip();
  if (image) {
    const edge = Math.min(image.width, image.height);
    ctx.drawImage(image, (image.width - edge) / 2, (image.height - edge) / 2, edge, edge, x, y, size, size);
  } else {
    const gradient = ctx.createLinearGradient(x, y, x + size, y + size);
    gradient.addColorStop(0, '#392554');
    gradient.addColorStop(1, '#1b1626');
    box(ctx, x, y, size, size, radius, gradient);
    ctx.strokeStyle = accent;
    ctx.lineWidth = Math.max(1, size / 100);
    ctx.globalAlpha = 0.65;
    for (const turn of [0, 0.6, 1.2]) {
      ctx.beginPath();
      ctx.ellipse(x + size / 2, y + size / 2, size * 0.27, size * 0.13, -0.9 + turn, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function artworkAccent(image) {
  if (!image) return auroraPurple;
  const sample = createCanvas(8, 8).getContext('2d');
  sample.drawImage(image, 0, 0, 8, 8);
  const { data } = sample.getImageData(0, 0, 8, 8);
  const channels = [0, 0, 0];
  let weight = 0;
  for (let index = 0; index < data.length; index += 4) {
    const rgb = [data[index], data[index + 1], data[index + 2]];
    const saturation = (Math.max(...rgb) - Math.min(...rgb)) * (data[index + 3] / 255);
    weight += saturation;
    rgb.forEach((value, channel) => { channels[channel] += value * saturation; });
  }
  return weight > 300
    ? `#${channels.map(value => Math.round((value / weight) * 0.54 + 112).toString(16).padStart(2, '0')).join('')}`
    : auroraPurple;
}

export function durationLabel(milliseconds) {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1_000);
  const minutes = Math.floor(seconds / 60);
  const remainder = String(seconds % 60).padStart(2, '0');
  return minutes < 60 ? `${minutes}:${remainder}` : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${remainder}`;
}

export function playbackStatus(state) {
  if (!state.current) return 'PLAYER IDLE';
  if (!state.online) return 'AUDIO OFFLINE';
  if (!state.connected) return 'CONNECTING';
  if (state.paused) return 'PAUSED';
  return state.playing ? 'NOW PLAYING' : 'LOADING TRACK';
}

function preview(ctx, track, image, label, empty, x, accent) {
  box(ctx, x, 546, 535, 104, 22, '#ffffff09');
  cover(ctx, image, x + 14, 560, 76, 14, accent);
  text(ctx, label, x + 110, 579, 17, muted, 400, 650);
  text(ctx, track?.title ?? empty, x + 110, 614, 23, track ? white : muted, 405, 600);
}

export async function renderMusicCard(state, { useArtworkAccent = false, loadArtwork = getArtwork } = {}) {
  const [main, previous, next] = await Promise.all([state.current, state.previous, state.next].map(loadArtwork));
  const accent = useArtworkAccent ? artworkAccent(main) : auroraPurple;
  const canvas = createCanvas(1200, 690);
  const ctx = canvas.getContext('2d');
  const backdrop = ctx.createLinearGradient(0, 0, 1200, 690);
  backdrop.addColorStop(0, '#21172f');
  backdrop.addColorStop(0.54, '#161121');
  backdrop.addColorStop(1, '#100d18');
  ctx.fillStyle = backdrop;
  ctx.fillRect(0, 0, 1200, 690);
  const glow = ctx.createRadialGradient(222, 271, 20, 222, 271, 420);
  glow.addColorStop(0, `${accent}38`);
  glow.addColorStop(1, `${accent}00`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1200, 690);

  box(ctx, 50, 51, 11, 11, 6, accent);
  text(ctx, 'AURORA  /  MUSIC', 77, 57, 23, white, 350, 700);
  const status = playbackStatus(state);
  box(ctx, 938, 36, 212, 42, 21, `${accent}25`);
  text(ctx, status, 956, 57, 18, accent, 182, 700);

  box(ctx, 48, 112, 380, 380, 28, `${accent}55`);
  cover(ctx, main, 51, 115, 374, 25, accent);
  const track = state.current;
  const wrapped = drawTitle(ctx, track?.title ?? 'Nothing playing');
  text(ctx, track?.artist ?? (track ? 'Unknown artist' : 'Use /play to add a track'), 470, wrapped ? 258 : 239, 29, muted, 680, 600);
  if (track?.album) text(ctx, track.album, 471, wrapped ? 300 : 284, 22, muted, 678);

  box(ctx, 470, 343, 680, 9, 5, '#ffffff22');
  const progress = track?.duration > 0 ? Math.min(1, state.position / track.duration) : 0;
  if (progress > 0) box(ctx, 470, 343, Math.max(9, 680 * progress), 9, 5, accent);
  text(ctx, durationLabel(state.position), 470, 375, 20, white, 185, 650);
  ctx.textAlign = 'right';
  text(ctx, track?.stream ? 'LIVE' : track?.duration ? durationLabel(track.duration) : '—', 1150, 375, 20, muted, 112, 600);
  ctx.textAlign = 'left';

  box(ctx, 470, 420, 269, 68, 18, '#ffffff0b');
  text(ctx, 'VOLUME', 488, 445, 15, muted, 90, 700);
  text(ctx, state.volume === null ? '—' : `${state.volume}%`, 488, 470, 20, white, 100, 700);
  for (let index = 0; index < 12; index++) {
    const active = state.volume !== null && state.volume > index * 100 / 12;
    const height = 10 + index * 2;
    box(ctx, 597 + index * 10, 470 - height, 5, height, 3, active ? accent : '#ffffff28');
  }

  preview(ctx, state.previous, previous, 'PREVIOUSLY PLAYED', 'No playback history', 50, accent);
  preview(ctx, state.next, next, 'UP NEXT', 'Queue is empty', 615, accent);
  return { image: await canvas.encode('png'), accent };
}

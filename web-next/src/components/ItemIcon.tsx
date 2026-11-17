import { createEffect } from 'solid-js'

function materialPalette (key: string): { main: string; light: string; dark: string } {
  if (key.includes('netherite')) return { main: '#574e54', light: '#7a6f76', dark: '#352f33' }
  if (key.includes('diamond')) return { main: '#4dd0e1', light: '#a7f3ff', dark: '#0097a7' }
  if (key.includes('gold')) return { main: '#ffd54f', light: '#fff394', dark: '#c79a00' }
  if (key.includes('iron') || key.includes('chain') || key.includes('shears')) return { main: '#d8dde2', light: '#ffffff', dark: '#8d99a6' }
  if (key.includes('copper')) return { main: '#d87a52', light: '#f4a986', dark: '#944a2a' }
  if (key.includes('emerald')) return { main: '#55e078', light: '#a6ffbc', dark: '#1c963c' }
  if (key.includes('redstone')) return { main: '#e53935', light: '#ff867c', dark: '#8e0000' }
  if (key.includes('lapis')) return { main: '#3955cc', light: '#7b92ff', dark: '#1a2a80' }
  if (key.includes('amethyst')) return { main: '#ab6be8', light: '#dfb4ff', dark: '#6c34a6' }
  if (key.includes('stone') || key.includes('deepslate') || key.includes('cobble')) return { main: '#8e9296', light: '#b8bcc0', dark: '#565a5e' }
  if (key.includes('prismarine')) return { main: '#5cb39c', light: '#93e6d0', dark: '#327362' }
  if (key.includes('glass')) return { main: '#8cc5d4', light: '#d6f5ff', dark: '#4f7a87' }
  if (key.includes('wood') || key.includes('oak') || key.includes('spruce') || key.includes('plank') || key.includes('chest') || key.includes('stick') || key.includes('bow')) {
    return { main: '#b8864b', light: '#dea96c', dark: '#734f24' }
  }
  if (key.includes('cooked') || key.includes('steak') || key.includes('bread') || key.includes('beef')) {
    return { main: '#b36b46', light: '#db936c', dark: '#6e3a1f' }
  }
  if (key.includes('apple') || key.includes('salmon') || key.includes('bed') || key.includes('crimson')) {
    return { main: '#d94c4c', light: '#ff8a80', dark: '#8c2222' }
  }
  if (key.includes('cod') || key.includes('water') || key.includes('ice')) return { main: '#5fa4db', light: '#a3d5ff', dark: '#2e6699' }
  if (key.includes('kelp') || key.includes('slime') || key.includes('cactus') || key.includes('moss') || key.includes('grass')) {
    return { main: '#5da649', light: '#92db7b', dark: '#346626' }
  }
  if (key.includes('sand') || key.includes('totem') || key.includes('torch') || key.includes('lantern')) {
    return { main: '#e6c563', light: '#fff2a6', dark: '#9e7c24' }
  }
  if (key.includes('obsidian') || key.includes('coal')) return { main: '#423654', light: '#6f5c8a', dark: '#20182b' }
  let h = 2166136261
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619)
  const r = 90 + (h & 110)
  const g = 90 + ((h >>> 8) & 110)
  const b = 90 + ((h >>> 16) & 110)
  return {
    main: `rgb(${r},${g},${b})`,
    light: `rgb(${Math.min(255, r + 45)},${Math.min(255, g + 45)},${Math.min(255, b + 45)})`,
    dark: `rgb(${Math.max(0, r - 45)},${Math.max(0, g - 45)},${Math.max(0, b - 45)})`
  }
}

function drawItemSprite (ctx: CanvasRenderingContext2D, rawName: string, name: string) {
  ctx.clearRect(0, 0, 16, 16)
  const key = (rawName || name || '').toLowerCase()
  if (!key) return
  const p = materialPalette(key)
  const px = (x: number, y: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c
    ctx.fillRect(x, y, w, h)
  }

  if (key.includes('sword')) {
    for (let i = 0; i < 9; i++) {
      px(13 - i, 2 + i, 2, 2, p.main)
      px(13 - i, 2 + i, 1, 1, p.light)
    }
    px(4, 9, 3, 1, '#a67b46')
    px(6, 10, 1, 3, '#a67b46')
    px(2, 12, 2, 2, '#6d4c2f')
    return
  }

  if (key.includes('pickaxe')) {
    for (let i = 0; i < 9; i++) px(3 + i, 12 - i, 1, 2, '#8b5e34')
    px(5, 2, 7, 2, p.main)
    px(4, 3, 2, 2, p.dark)
    px(11, 3, 2, 6, p.main)
    px(6, 2, 5, 1, p.light)
    return
  }

  if (key.includes('shovel')) {
    for (let i = 0; i < 8; i++) px(3 + i, 12 - i, 1, 2, '#8b5e34')
    px(10, 2, 4, 4, p.main)
    px(11, 2, 2, 2, p.light)
    return
  }

  if (key.includes('axe')) {
    for (let i = 0; i < 9; i++) px(3 + i, 12 - i, 1, 2, '#8b5e34')
    px(8, 2, 5, 4, p.main)
    px(11, 5, 3, 3, p.dark)
    px(9, 2, 3, 1, p.light)
    return
  }

  if (key.includes('trident')) {
    for (let i = 0; i < 9; i++) px(3 + i, 12 - i, 1, 2, '#5cb39c')
    px(10, 1, 1, 4, '#a7f3ff')
    px(12, 2, 1, 4, '#a7f3ff')
    px(11, 3, 4, 1, '#a7f3ff')
    return
  }

  if (key.includes('bow') || key.includes('crossbow')) {
    px(4, 3, 2, 2, '#8b5e34')
    px(6, 2, 4, 2, '#b8864b')
    px(10, 4, 2, 4, '#8b5e34')
    px(9, 8, 2, 4, '#b8864b')
    px(6, 12, 3, 2, '#8b5e34')
    px(4, 5, 1, 7, '#e0e0e0')
    return
  }

  if (key.includes('shield')) {
    px(3, 2, 10, 10, '#8b5e34')
    px(4, 3, 8, 8, p.main)
    px(5, 12, 6, 2, '#8b5e34')
    px(6, 4, 4, 6, p.light)
    return
  }

  if (key.includes('totem')) {
    px(5, 3, 6, 4, '#ffd54f')
    px(3, 6, 10, 3, '#c79a00')
    px(5, 7, 6, 6, '#ffd54f')
    px(6, 4, 1, 1, '#4caf50')
    px(9, 4, 1, 1, '#4caf50')
    return
  }

  if (key.includes('helmet') || key.includes('cap')) {
    px(3, 4, 10, 8, p.main)
    px(4, 3, 8, 2, p.light)
    px(5, 8, 6, 4, '#00000000')
    ctx.clearRect(5, 8, 6, 4)
    return
  }

  if (key.includes('chestplate') || key.includes('tunic')) {
    px(2, 3, 12, 4, p.main)
    px(4, 4, 8, 9, p.main)
    px(6, 3, 4, 2, '#00000000')
    ctx.clearRect(6, 3, 4, 2)
    px(5, 5, 6, 2, p.light)
    return
  }

  if (key.includes('leggings') || key.includes('pants')) {
    px(3, 3, 10, 4, p.main)
    px(3, 7, 4, 6, p.main)
    px(9, 7, 4, 6, p.main)
    px(4, 4, 8, 1, p.light)
    return
  }

  if (key.includes('boots')) {
    px(2, 7, 5, 6, p.main)
    px(9, 7, 5, 6, p.main)
    px(2, 11, 5, 2, p.dark)
    px(9, 11, 5, 2, p.dark)
    return
  }

  if (key.includes('apple') || key.includes('beef') || key.includes('steak') || key.includes('pork') || key.includes('chicken') || key.includes('bread') || key.includes('carrot') || key.includes('potato') || key.includes('cod') || key.includes('salmon')) {
    px(4, 5, 8, 7, p.main)
    px(5, 4, 6, 2, p.light)
    px(5, 11, 6, 2, p.dark)
    px(7, 2, 2, 2, '#5da649')
    return
  }

  if (key.includes('potion') || key.includes('bottle')) {
    px(6, 2, 4, 2, '#b8864b')
    px(6, 4, 4, 2, '#a7f3ff')
    px(4, 6, 8, 7, '#c77dff')
    px(5, 7, 3, 3, '#f3d9ff')
    return
  }

  if (key.includes('pearl') || key.includes('ender') || key.includes('slime_ball') || key.includes('snowball')) {
    px(4, 4, 8, 8, p.main)
    px(5, 3, 6, 10, p.main)
    px(3, 5, 10, 6, p.main)
    px(5, 5, 3, 3, p.light)
    return
  }

  if (key.includes('torch') || key.includes('lantern')) {
    px(7, 5, 2, 9, '#8b5e34')
    px(6, 2, 4, 4, '#ffd54f')
    px(7, 3, 2, 2, '#ffffff')
    return
  }

  if (key.includes('bed')) {
    px(2, 7, 12, 4, p.main)
    px(2, 7, 4, 3, '#f2f2f2')
    px(2, 11, 2, 3, '#734f24')
    px(12, 11, 2, 3, '#734f24')
    return
  }

  if (key.includes('ingot') || key.includes('brick')) {
    px(3, 5, 10, 6, p.main)
    px(4, 4, 8, 2, p.light)
    px(3, 10, 10, 2, p.dark)
    return
  }

  // Isometric voxel cube for blocks & generic items
  px(3, 3, 10, 4, p.light)
  px(3, 7, 5, 6, p.main)
  px(8, 7, 5, 6, p.dark)
  px(5, 2, 6, 2, p.light)
}

export default function ItemIcon (props: { rawName?: string; name?: string; size?: number }) {
  let canvas: HTMLCanvasElement | undefined

  createEffect(() => {
    const raw = props.rawName || ''
    const label = props.name || ''
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    drawItemSprite(ctx, raw, label)
  })

  const pxSize = () => props.size || 28

  return (
    <canvas
      ref={canvas}
      width={16}
      height={16}
      class="item-icon"
      style={{ width: `${pxSize()}px`, height: `${pxSize()}px` }}
      aria-hidden="true"
    />
  )
}

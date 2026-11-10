/** Same 8×8 cut-corner pixel pin used on the map. */
export function drawPixelPin (
  ctx: CanvasRenderingContext2D,
  originX: number,
  originY: number,
  color: string,
  hidden = false,
  step = 2
) {
  const size = 8
  const cut = 1
  const thickness = hidden ? 1 : 0
  ctx.fillStyle = color
  for (let row = 0; row < size; row++) {
    const inset = row < cut ? cut - row : row >= size - cut ? row - (size - 1 - cut) : 0
    for (let col = inset; col < size - inset; col++) {
      if (thickness > 0) {
        const inner = size - 2
        const ir = row - 1
        const ic = col - 1
        if (ir >= 0 && ir < inner && ic >= 0 && ic < inner) continue
      }
      ctx.fillRect(originX + col * step, originY + row * step, step, step)
    }
  }
  return size * step
}

export function pinCanvasSize (step = 2) {
  return 8 * step
}

import { createEffect, type JSX } from 'solid-js'
import { drawPixelPin, pinCanvasSize } from '../pixel-pin'

const STEP = 3

function resolveColor (value: string) {
  if (!value.startsWith('var(')) return value
  const name = value.slice(4, -1).split(',')[0].trim()
  const resolved = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return resolved || '#89d7a6'
}

export default function PixelPin (props: {
  color: string
  hidden?: boolean
  label?: string
}): JSX.Element {
  let canvas: HTMLCanvasElement | undefined
  const size = pinCanvasSize(STEP)

  createEffect(() => {
    if (!canvas) return
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, size, size)
    drawPixelPin(ctx, 0, 0, resolveColor(props.color), Boolean(props.hidden), STEP)
  })

  return (
    <canvas
      ref={canvas}
      class="pixel-pin"
      width={size}
      height={size}
      aria-hidden={props.label ? undefined : 'true'}
      aria-label={props.label}
    />
  )
}

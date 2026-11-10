import { Show, type JSX } from 'solid-js'

export default function CardTitle (props: { title: string; meta?: string | number }): JSX.Element {
  return (
    <div class="card-head">
      <h2 class="card-title">{props.title}</h2>
      <Show when={props.meta != null && props.meta !== ''}><p class="card-meta">{props.meta}</p></Show>
    </div>
  )
}

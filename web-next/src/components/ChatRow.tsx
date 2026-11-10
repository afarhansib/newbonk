import { createEffect } from 'solid-js'
import { formatTime, paintChat } from '../chat-text'
import { glyphRev } from '../glyphs'
import type { ChatLine } from '../types'

export default function ChatRow (props: { line: ChatLine }) {
  let body: HTMLParagraphElement | undefined
  createEffect(() => {
    glyphRev()
    if (body) paintChat(body, props.line.text)
  })
  return (
    <li>
      <p ref={body} />
      <time datetime={props.line.at}>{formatTime(props.line.at)}</time>
    </li>
  )
}

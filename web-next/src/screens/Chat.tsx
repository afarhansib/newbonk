import { createEffect, createSignal, For, onMount, Show } from 'solid-js'
import ChatRow from '../components/ChatRow'
import { chatLines, loadOlderChat } from '../chat-feed'
import { submitFormOnEnter } from '../form-enter'
import { pixelChat } from '../prefs'
import { postJson } from '../store'

export default function ChatScreen () {
  const [error, setError] = createSignal('')
  const [text, setText] = createSignal('')
  let scroller: HTMLDivElement | undefined
  let stick = true

  onMount(() => {
    queueMicrotask(() => {
      if (scroller) scroller.scrollTop = scroller.scrollHeight
    })
  })

  createEffect(() => {
    chatLines()
    if (!stick || !scroller) return
    queueMicrotask(() => {
      if (scroller) scroller.scrollTop = scroller.scrollHeight
    })
  })

  async function send (event: Event) {
    event.preventDefault()
    const value = text().trim()
    if (!value) return
    setError('')
    try {
      await postJson('/api/chat', { text: value })
      setText('')
      stick = true
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The bot could not send that')
    }
  }

  function onScroll () {
    if (!scroller) return
    stick = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80
    if (scroller.scrollTop < 40) void loadOlderChat(scroller)
  }

  return (
    <section class={pixelChat() ? 'screen chat-screen active pixel-font' : 'screen chat-screen active'}>
      <div class="chat-scroll" ref={scroller} onScroll={onScroll}>
        <Show when={!chatLines().length}><p class="empty">No chat yet.</p></Show>
        <ol class="chat">
          <For each={chatLines()}>{(line) => <ChatRow line={line} />}</For>
        </ol>
      </div>
      <form class="composer" onSubmit={send}>
        <md-outlined-text-field
          label="Message, or /command"
          value={text()}
          onInput={(event) => setText((event.currentTarget as HTMLInputElement).value)}
          onKeyDown={submitFormOnEnter}
        />
        <md-filled-button type="submit">Send</md-filled-button>
      </form>
      {error() && <p class="error">{error()}</p>}
    </section>
  )
}

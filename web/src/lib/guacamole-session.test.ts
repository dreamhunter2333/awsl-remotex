import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AudioPlayer, InputStream } from "guacamole-common-js"

import type { GuacamoleSDK } from "./guacamole-sdk"
import { GuacamoleSession } from "./guacamole-session"
import {
  authenticateGuacamole,
  buildGuacamoleConnectData,
  classifyGuacamoleFailure,
  readGuacamoleTicket,
} from "./guacamole-connection"

class FakeDocument {
  activeElement: FakeElement | null = null
  readonly listeners = new Map<string, EventListener>()
  readonly documentElement = {}
  readonly querySelector = vi.fn().mockReturnValue(null)
  readonly defaultView: { MutationObserver: typeof MutationObserver }
  private observer?: MutationCallback

  constructor() {
    const owner = this
    this.defaultView = {
      MutationObserver: class {
        constructor(callback: MutationCallback) { owner.observer = callback }
        disconnect() {}
        observe() {}
        takeRecords() { return [] }
      },
    }
  }

  mutate() {
    this.observer?.([], {} as MutationObserver)
  }

  addEventListener(type: string, listener: EventListener) { this.listeners.set(type, listener) }
}

class FakeElement {
  clientHeight = 900
  clientWidth = 1600
  ownerDocument = new FakeDocument()
  style: Record<string, string> = {}
  value = ""
  children: unknown[] = []
  listeners = new Map<string, EventListener>()
  localKeyboard = false

  addEventListener(type: string, listener: EventListener) { this.listeners.set(type, listener) }
  closest() { return this.localKeyboard ? this : null }
  removeEventListener(type: string) { this.listeners.delete(type) }
  focus() { this.ownerDocument.activeElement = this }
  replaceChildren(...children: unknown[]) { this.children = children }
}

function createSDK() {
  const clients: FakeClient[] = []
  const keyboards: FakeKeyboard[] = []
  const mice: FakeMouse[] = []
  const touchpads: FakeMouse[] = []
  const readers: FakeStringReader[] = []
  const writers: FakeStringWriter[] = []
  const audioContext = { state: "suspended", createBuffer: vi.fn(), resume: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined) }
  window.AudioContext = vi.fn(function () { return audioContext }) as unknown as typeof AudioContext

  class FakeDisplay {
    readonly element = new FakeElement()
    oncursor: ((canvas: HTMLCanvasElement, x: number, y: number) => void) | null = null
    onresize: (() => void) | null = null
    scaleValue = 0
    cursorShown = false
    getElement() { return this.element as unknown as HTMLElement }
    getHeight() { return 1080 }
    getWidth() { return 1920 }
    scale(value: number) { this.scaleValue = value }
    showCursor(value: boolean) { this.cursorShown = value }
  }

  class FakeClient {
    static State = { CONNECTED: 3, DISCONNECTED: 5 }
    readonly display = new FakeDisplay()
    connectData = ""
    disconnected = false
    keyEvents: Array<[number, number]> = []
    mouseStates: unknown[] = []
    sizes: Array<[number, number]> = []
    onclipboard: ((stream: unknown, mimetype: string) => void) | null = null
    onaudio: ((stream: InputStream, mimetype: string) => AudioPlayer | null) | null = null
    onerror: ((status: { code: number; message?: string }) => void) | null = null
    onstatechange: ((state: number) => void) | null = null
    constructor() { clients.push(this) }
    connect(data: string) { this.connectData = data }
    createClipboardStream() { return {} }
    disconnect() { this.disconnected = true }
    getDisplay() { return this.display }
    sendKeyEvent(pressed: number, keysym: number) { this.keyEvents.push([pressed, keysym]) }
    sendMouseState(state: unknown) { this.mouseStates.push({ ...state as object }) }
    sendSize(width: number, height: number) { this.sizes.push([width, height]) }
  }

  class FakeKeyboard {
    onkeydown: ((keysym: number) => boolean) | null = null
    onkeyup: ((keysym: number) => void) | null = null
    private readonly pressed = new Set<number>()
    reset = vi.fn(() => {
      for (const keysym of this.pressed) this.onkeyup?.(keysym)
      this.pressed.clear()
    })
    constructor(readonly element: Element) { keyboards.push(this) }
    press(keysym: number) {
      this.pressed.add(keysym)
      return this.onkeydown?.(keysym)
    }
    release(keysym: number) {
      if (!this.pressed.delete(keysym)) return
      this.onkeyup?.(keysym)
    }
  }

  class FakeMouse {
    listener?: (event: unknown) => void
    listeners = new Map<string, (event: unknown) => void>()
    cursor?: [HTMLCanvasElement, number, number]
    on(type: string, listener: (event: unknown) => void) { this.listeners.set(type, listener) }
    onEach(_types: string[], listener: (event: unknown) => void) { this.listener = listener }
    setCursor(canvas: HTMLCanvasElement, x: number, y: number) {
      this.cursor = [canvas, x, y]
      return true
    }
  }
  class MouseImpl extends FakeMouse { constructor() { super(); mice.push(this) } }
  class TouchpadImpl extends FakeMouse { constructor() { super(); touchpads.push(this) } }
  Object.assign(MouseImpl, { Touchpad: TouchpadImpl })

  class FakeStringReader {
    ontext: ((value: string) => void) | null = null
    onend: (() => void) | null = null
    constructor() { readers.push(this) }
  }
  class FakeStringWriter {
    text = ""
    ended = false
    constructor() { writers.push(this) }
    sendText(value: string) { this.text += value }
    sendEnd() { this.ended = true }
  }

  const sdk = {
    API_VERSION: "1.6.0",
    ArrayBufferReader: class {
      ondata: ((data: ArrayBuffer) => void) | null = null
      constructor(stream: InputStream) { stream.onblob = () => this.ondata?.(new ArrayBuffer(4)) }
    },
    RawAudioFormat: { parse: () => ({ bytesPerSample: 2, channels: 2, rate: 44100 }) },
    AudioPlayer: { getSupportedTypes: () => ["audio/L16"] },
    Client: FakeClient,
    Keyboard: FakeKeyboard,
    Mouse: MouseImpl,
    StringReader: FakeStringReader,
    StringWriter: FakeStringWriter,
    VideoPlayer: { getSupportedTypes: () => [] },
    WebSocketTunnel: class {},
  } as unknown as GuacamoleSDK
  return { audioContext, clients, keyboards, mice, readers, sdk, touchpads, writers }
}

describe("Guacamole direct session", () => {
  beforeEach(() => {
    vi.stubGlobal("navigator", { platform: "MacIntel" })
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { location: { origin: "https://remotex.example" } },
    })
    vi.stubGlobal("InputEvent", class {
      readonly type = "input"
      constructor(readonly data: string, readonly isComposing = false) {}
    })
    vi.stubGlobal("CompositionEvent", class {
      readonly type = "compositionend"
      constructor(readonly data: string) {}
    })
  })

  it("reads the encrypted JSON ticket from the legacy connection URL", () => {
    expect(readGuacamoleTicket("/guacamole/?data=encrypted%2Bticket%3D")).toBe("encrypted+ticket=")
  })

  it("builds the direct client tunnel handshake", () => {
    const value = new URLSearchParams(buildGuacamoleConnectData({
      connectionID: "Atlas Desktop",
      authToken: "token",
      dataSource: "json",
      width: 1920,
      height: 1080,
      dpi: 192,
      audio: ["audio/L16"],
      video: [],
    }))
    expect(value.get("GUAC_ID")).toBe("Atlas Desktop")
    expect(value.get("GUAC_TYPE")).toBe("c")
    expect(value.get("GUAC_WIDTH")).toBe("1920")
    expect(value.getAll("GUAC_AUDIO")).toEqual(["audio/L16"])
    expect(value.getAll("GUAC_IMAGE")).toEqual(["image/webp", "image/png", "image/jpeg"])
  })

  it("authenticates the JSON ticket without browser storage", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ authToken: "token", dataSource: "json" }),
    })
    vi.stubGlobal("fetch", fetchMock)
    await expect(authenticateGuacamole("ticket", new AbortController().signal)).resolves.toEqual({ authToken: "token", dataSource: "json" })
    expect(fetchMock).toHaveBeenCalledWith("/guacamole/api/tokens", expect.objectContaining({ method: "POST" }))
    vi.unstubAllGlobals()
  })

  it.each([
    [{ code: 0x0301 }, "authentication"],
    [{ code: 0x0207 }, "dns"],
    [{ code: 0x0202 }, "timeout"],
    [{ code: 0x0201 }, "busy"],
    [{ code: 0x0209 }, "conflict"],
    [{ code: 0x0208 }, "upstream"],
    [{ code: 0x0203, message: "certificate verify failed" }, "certificate"],
    [{ code: 0x0203, message: "CredSSP security negotiation failed" }, "security"],
  ] as const)("classifies protocol failures", (status, expected) => {
    expect(classifyGuacamoleFailure(status)).toBe(expected)
  })

  it("owns the full SDK lifecycle and preserves official touchpad scroll state", async () => {
    const runtime = createSDK()
    const displayHost = new FakeElement()
    const displaySurface = new FakeElement()
    const keyboardInput = new FakeElement()
    const ready = vi.fn()
    const ended = vi.fn()
    const activity = vi.fn()
    const audioChanged = vi.fn()
    const clipboard = vi.fn()
    const revoke = vi.fn().mockResolvedValue(undefined)
    const writeClipboard = vi.fn().mockResolvedValue(undefined)
    const session = new GuacamoleSession(
      displayHost as unknown as HTMLElement,
      displaySurface as unknown as HTMLElement,
      keyboardInput as unknown as HTMLTextAreaElement,
      { isActive: () => true, onActivity: activity, onAudioChanged: audioChanged, onClipboard: clipboard, onDisplayResize: vi.fn(), onEnded: ended, onReady: ready },
      {
        authenticate: vi.fn().mockResolvedValue({ authToken: "token", dataSource: "json" }),
        loadSDK: vi.fn().mockResolvedValue(runtime.sdk),
        pixelRatio: () => 2,
        revoke,
        writeClipboard,
      },
    )

    await session.connect("Atlas Desktop", "/guacamole/?data=ticket", true)
    const client = runtime.clients[0]
    expect(new URLSearchParams(client.connectData).get("GUAC_ID")).toBe("Atlas Desktop")
    expect(new URLSearchParams(client.connectData).getAll("GUAC_AUDIO")).toEqual(["audio/L8", "audio/L16"])
    const audioStream = {} as InputStream
    client.onaudio?.(audioStream, "audio/L16;rate=44100,channels=2")
    audioStream.onblob?.("AAAAAA==")
    expect(window.AudioContext).not.toHaveBeenCalled()
    expect(audioChanged).not.toHaveBeenCalled()
    expect(runtime.keyboards[0].element).toBe(keyboardInput.ownerDocument)

    client.onstatechange?.(3)
    expect(ready).toHaveBeenCalledOnce()
    expect(keyboardInput.ownerDocument.activeElement).toBe(keyboardInput)
    session.toggleAudio()
    expect(window.AudioContext).toHaveBeenCalledOnce()
    expect(runtime.audioContext.resume).toHaveBeenCalledOnce()
    expect(audioChanged).toHaveBeenLastCalledWith(true)
    session.toggleAudio()
    expect(runtime.audioContext.close).toHaveBeenCalledOnce()
    expect(audioChanged).toHaveBeenLastCalledWith(false)
    expect(runtime.clients).toHaveLength(1)
    expect(client.disconnected).toBe(false)

    session.fitDisplay()
    session.resizeRemote()
    expect(client.display.scaleValue).toBeCloseTo(5 / 6)
    expect(client.sizes).toEqual([[3200, 1800]])

    runtime.keyboards[0].press(0x4e2d)
    runtime.keyboards[0].release(0x4e2d)
    expect(client.keyEvents).toContainEqual([1, 0x4e2d])
    expect(client.keyEvents).toContainEqual([0, 0x4e2d])

    runtime.keyboards[0].press(0xffe3)
    keyboardInput.ownerDocument.querySelector.mockReturnValue({})
    expect(runtime.keyboards[0].onkeydown?.(0x61)).toBe(true)
    expect(client.keyEvents).not.toContainEqual([1, 0x61])
    keyboardInput.ownerDocument.mutate()
    expect(runtime.keyboards[0].reset).toHaveBeenCalledOnce()
    expect(runtime.keyboards[0].onkeydown).toBeNull()
    expect(runtime.keyboards[0].onkeyup).toBeNull()
    expect(client.keyEvents).toContainEqual([0, 0xffe3])

    keyboardInput.ownerDocument.querySelector.mockReturnValue(null)
    keyboardInput.ownerDocument.mutate()
    runtime.keyboards[0].press(0x61)
    runtime.keyboards[0].release(0x61)
    expect(client.keyEvents).toContainEqual([1, 0x61])
    expect(client.keyEvents).toContainEqual([0, 0x61])

    const localInput = new FakeElement()
    localInput.ownerDocument = keyboardInput.ownerDocument
    localInput.localKeyboard = true
    localInput.focus()
    const localKeyEventCount = client.keyEvents.length
    expect(runtime.keyboards[0].onkeydown?.(0x62)).toBe(true)
    runtime.keyboards[0].onkeyup?.(0x62)
    expect(client.keyEvents).toHaveLength(localKeyEventCount)
    keyboardInput.focus()

    const captured = vi.fn()
    runtime.keyboards[0].press(0xffe1)
    expect(session.captureKeys(captured)).toEqual(expect.any(Function))
    expect(client.keyEvents.at(-1)).toEqual([0, 0xffe1])
    runtime.keyboards[0].release(0xffe1)
    const keyEventCount = client.keyEvents.length
    runtime.keyboards[0].press(0xffe3)
    runtime.keyboards[0].press(0xffe5)
    runtime.keyboards[0].release(0xffe5)
    runtime.keyboards[0].release(0xffe3)
    expect(captured).toHaveBeenCalledWith([0xffe3, 0xffe5])
    expect(client.keyEvents).toHaveLength(keyEventCount)

    const cursor = {} as HTMLCanvasElement
    client.display.oncursor?.(cursor, 4, 6)
    expect(runtime.mice[0].cursor).toEqual([cursor, 4, 6])
    runtime.mice[0].listener?.({ type: "mousemove", state: { x: 1, y: 2 } })
    expect(client.display.cursorShown).toBe(false)

    keyboardInput.value = "软键盘"
    keyboardInput.listeners.get("input")?.(new InputEvent("软键盘") as unknown as Event)
    expect(keyboardInput.value).toBe("")

    const scrollState = { x: 10, y: 20, up: true, down: false }
    runtime.touchpads[0].listener?.({ type: "mouseup", state: scrollState })
    expect(client.mouseStates.at(-1)).toEqual(scrollState)
    expect(client.display.cursorShown).toBe(true)

    client.onclipboard?.({}, "text/plain")
    runtime.readers[0].ontext?.("远程")
    runtime.readers[0].ontext?.("剪贴板")
    runtime.readers[0].onend?.()
    await Promise.resolve()
    expect(writeClipboard).toHaveBeenCalledWith("远程剪贴板")
    expect(clipboard).toHaveBeenCalledWith("remote-to-local", true, "远程剪贴板")

    await session.disconnect()
    expect(audioChanged).toHaveBeenLastCalledWith(false)
    expect(runtime.audioContext.close).toHaveBeenCalledOnce()
    expect(client.disconnected).toBe(true)
    expect(revoke).toHaveBeenCalledWith("token")
    expect(ended).not.toHaveBeenCalled()
  })

  it("syncs changed local clipboard content without injecting a paste shortcut", async () => {
    const runtime = createSDK()
    const keyboardInput = new FakeElement()
    const readClipboard = vi.fn().mockResolvedValue("本机剪贴板")
    const clipboard = vi.fn()
    const session = new GuacamoleSession(
      new FakeElement() as unknown as HTMLElement,
      new FakeElement() as unknown as HTMLElement,
      keyboardInput as unknown as HTMLTextAreaElement,
      { isActive: () => true, onActivity: vi.fn(), onClipboard: clipboard, onDisplayResize: vi.fn(), onEnded: vi.fn(), onReady: vi.fn() },
      {
        authenticate: vi.fn().mockResolvedValue({ authToken: "token", dataSource: "json" }),
        loadSDK: vi.fn().mockResolvedValue(runtime.sdk),
        readClipboard,
        revoke: vi.fn().mockResolvedValue(undefined),
      },
    )

    await session.connect("Clipboard Sync", "/guacamole/?data=ticket")
    expect(new URLSearchParams(runtime.clients[0].connectData).getAll("GUAC_AUDIO")).toEqual([])
    runtime.clients[0].onstatechange?.(3)
    await session.syncClipboard()
    expect(runtime.writers.at(-1)).toMatchObject({ text: "本机剪贴板", ended: true })
    expect(runtime.clients[0].keyEvents).toEqual([])
    expect(readClipboard).toHaveBeenCalledOnce()
    expect(clipboard).toHaveBeenCalledWith("local-to-remote", true, "本机剪贴板")

    await session.syncClipboard()
    expect(runtime.writers).toHaveLength(1)

    readClipboard.mockResolvedValue("更新后的剪贴板")
    await session.syncClipboard()
    expect(runtime.writers).toHaveLength(2)
    expect(runtime.writers.at(-1)).toMatchObject({ text: "更新后的剪贴板", ended: true })

    expect(session.setClipboard("弹窗中的剪贴板")).toBe(true)
    expect(runtime.writers).toHaveLength(3)
    expect(runtime.writers.at(-1)).toMatchObject({ text: "弹窗中的剪贴板", ended: true })
    expect(clipboard).toHaveBeenLastCalledWith("local-to-remote", true, "弹窗中的剪贴板")

    readClipboard.mockRejectedValue(new Error("denied"))
    await session.syncClipboard("background")
    expect(clipboard).toHaveBeenCalledTimes(3)
    await Promise.all([session.syncClipboard("background"), session.syncClipboard()])
    expect(clipboard).toHaveBeenCalledTimes(4)
    await session.syncClipboard()
    expect(clipboard).toHaveBeenCalledTimes(5)
    expect(clipboard).toHaveBeenLastCalledWith("local-to-remote", false)

    runtime.keyboards[0].press(0xffe3)
    runtime.keyboards[0].press(0x76)
    runtime.keyboards[0].release(0x76)
    runtime.keyboards[0].release(0xffe3)
    expect(runtime.clients[0].keyEvents).toEqual([[1, 0xffe3], [1, 0x76], [0, 0x76], [0, 0xffe3]])
    await session.disconnect()
  })

  it.each([
    { ctrlKey: true, metaKey: false, shiftKey: false, keys: [0xffe3, 0x76] },
    { ctrlKey: true, metaKey: false, shiftKey: true, keys: [0xffe3, 0xffe1, 0x76] },
    { ctrlKey: false, metaKey: true, shiftKey: false, keys: [0xffe7, 0x76] },
  ])("syncs clipboard before forwarding a paste shortcut: $keys", async ({ keys, ...modifiers }) => {
    vi.stubGlobal("navigator", { platform: modifiers.ctrlKey ? "MacIntel" : "Win32" })
    const runtime = createSDK()
    const input = new FakeElement()
    let resolveRead!: (text: string) => void
    const readClipboard = vi.fn(() => new Promise<string>((resolve) => { resolveRead = resolve }))
    const session = new GuacamoleSession(
      new FakeElement() as unknown as HTMLElement,
      new FakeElement() as unknown as HTMLElement,
      input as unknown as HTMLTextAreaElement,
      { isActive: () => true, onActivity: vi.fn(), onDisplayResize: vi.fn(), onEnded: vi.fn(), onReady: vi.fn() },
      {
        authenticate: vi.fn().mockResolvedValue({ authToken: "token", dataSource: "json" }),
        loadSDK: vi.fn().mockResolvedValue(runtime.sdk), readClipboard, revoke: vi.fn().mockResolvedValue(undefined),
      },
    )
    await session.connect("Desktop", "/guacamole/?data=ticket")
    const client = runtime.clients[0]
    client.onstatechange?.(3)
    const event = {
      ...modifiers, key: "v", altKey: false, repeat: false,
      preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    }
    const keydown = () => input.ownerDocument.listeners.get("keydown")?.(event as unknown as KeyboardEvent)
    const modifiersHeld = keys.slice(0, -1)
    for (const key of modifiersHeld) runtime.keyboards[0].press(key)
    const syncing = session.syncClipboard()
    keydown()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(readClipboard).toHaveBeenCalledOnce()
    expect(client.keyEvents).toEqual(modifiersHeld.map((key) => [1, key]))
    resolveRead("clipboard-before-paste")
    await syncing
    await Promise.resolve()
    expect(runtime.writers.at(-1)).toMatchObject({ text: "clipboard-before-paste", ended: true })
    expect(client.keyEvents).toEqual([
      ...modifiersHeld.map((key) => [1, key]), [1, 0x76], [0, 0x76],
    ])
    runtime.keyboards[0].press(0x61)
    runtime.keyboards[0].release(0x61)
    expect(client.keyEvents.slice(-4)).toEqual([[1, 0x76], [0, 0x76], [1, 0x61], [0, 0x61]])
    for (const key of modifiersHeld) runtime.keyboards[0].release(key)

    const previousEvents = client.keyEvents.length
    for (const localInput of [false, true]) {
      keydown()
      const pendingPaste = session.syncClipboard()
      input.ownerDocument.querySelector.mockReturnValue(localInput ? null : { open: true })
      input.localKeyboard = localInput
      input.ownerDocument.mutate()
      resolveRead("clipboard while focus is local")
      await pendingPaste
      await Promise.resolve()
      expect(client.keyEvents).toHaveLength(previousEvents)
      expect(runtime.writers).toHaveLength(1)
      input.ownerDocument.querySelector.mockReturnValue(null)
      input.localKeyboard = false
      input.ownerDocument.mutate()
    }

    keydown()
    await session.disconnect()
    resolveRead("stale clipboard")
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(client.keyEvents).toHaveLength(previousEvents)
    expect(runtime.writers).toHaveLength(1)
  })

  it.each(["MacIntel", "Win32"])("routes native text paste without reading permission and keeps modal input local: %s", async (platform) => {
    vi.stubGlobal("navigator", { platform })
    const runtime = createSDK()
    const input = new FakeElement()
    let active = true
    const readClipboard = vi.fn()
    const session = new GuacamoleSession(
      new FakeElement() as unknown as HTMLElement,
      new FakeElement() as unknown as HTMLElement,
      input as unknown as HTMLTextAreaElement,
      { isActive: () => active, onActivity: vi.fn(), onDisplayResize: vi.fn(), onEnded: vi.fn(), onReady: vi.fn() },
      {
        authenticate: vi.fn().mockResolvedValue({ authToken: "token", dataSource: "json" }),
        loadSDK: vi.fn().mockResolvedValue(runtime.sdk), readClipboard, revoke: vi.fn().mockResolvedValue(undefined),
      },
    )
    await session.connect("Desktop", "/guacamole/?data=ticket")
    runtime.clients[0].onstatechange?.(3)
    const event = { clipboardData: { types: ["text/plain"], getData: () => "native paste" }, preventDefault: vi.fn() }
    const paste = () => input.ownerDocument.listeners.get("paste")?.(event as unknown as ClipboardEvent)
    input.ownerDocument.querySelector.mockReturnValue({ open: true })
    paste()
    input.ownerDocument.querySelector.mockReturnValue(null)
    active = false
    paste()
    active = true
    input.localKeyboard = true
    paste()
    expect(runtime.writers).toHaveLength(0)
    expect(event.preventDefault).not.toHaveBeenCalled()
    input.localKeyboard = false
    const shortcut = {
      ctrlKey: platform === "Win32", metaKey: platform === "MacIntel", shiftKey: false,
      key: "v", altKey: false, repeat: false, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn(),
    }
    input.ownerDocument.listeners.get("keydown")?.(shortcut as unknown as KeyboardEvent)
    expect(shortcut.preventDefault).not.toHaveBeenCalled()
    paste()
    expect(runtime.writers.at(-1)).toMatchObject({ text: "native paste", ended: true })
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(readClipboard).not.toHaveBeenCalled()
    const modifier = platform === "Win32" ? 0xffe3 : 0xffe7
    expect(runtime.clients[0].keyEvents).toEqual([[1, modifier], [1, 0x76], [0, 0x76], [0, modifier]])
    await session.disconnect()
  })

  it("isolates clipboard operations across reconnections", async () => {
    const runtime = createSDK()
    const input = new FakeElement()
    let finishOldRead!: (text: string) => void
    const readClipboard = vi.fn()
      .mockReturnValueOnce(new Promise<string>((resolve) => { finishOldRead = resolve }))
      .mockResolvedValueOnce("current clipboard")
    const writeClipboard = vi.fn().mockResolvedValue(undefined)
    const session = new GuacamoleSession(
      new FakeElement() as unknown as HTMLElement,
      new FakeElement() as unknown as HTMLElement,
      input as unknown as HTMLTextAreaElement,
      { isActive: () => true, onActivity: vi.fn(), onDisplayResize: vi.fn(), onEnded: vi.fn(), onReady: vi.fn() },
      {
        authenticate: vi.fn().mockResolvedValue({ authToken: "token", dataSource: "json" }),
        loadSDK: vi.fn().mockResolvedValue(runtime.sdk), readClipboard, writeClipboard, revoke: vi.fn().mockResolvedValue(undefined),
      },
    )
    await session.connect("Desktop", "/guacamole/?data=old")
    const first = runtime.clients[0]
    first.onstatechange?.(3)
    first.onclipboard?.({}, "text/plain")
    const staleRead = session.syncClipboard()

    await session.connect("Desktop", "/guacamole/?data=new")
    runtime.clients[1].onstatechange?.(3)
    await session.syncClipboard()
    runtime.readers[0].ontext?.("old remote clipboard")
    runtime.readers[0].onend?.()
    finishOldRead("old local clipboard")
    await staleRead

    expect(runtime.writers.map(({ text }) => text)).toEqual(["current clipboard"])
    expect(writeClipboard).not.toHaveBeenCalled()
    await session.dispose()
  })

  it("reports a protocol error once and differentiates the cause", async () => {
    const runtime = createSDK()
    const ended = vi.fn()
    const session = new GuacamoleSession(
      new FakeElement() as unknown as HTMLElement,
      new FakeElement() as unknown as HTMLElement,
      new FakeElement() as unknown as HTMLTextAreaElement,
      { isActive: () => true, onActivity: vi.fn(), onDisplayResize: vi.fn(), onEnded: ended, onReady: vi.fn() },
      {
        authenticate: vi.fn().mockResolvedValue({ authToken: "token", dataSource: "json" }),
        loadSDK: vi.fn().mockResolvedValue(runtime.sdk),
        revoke: vi.fn().mockResolvedValue(undefined),
      },
    )
    await session.connect("Aurora Workstation", "/guacamole/?data=ticket")
    runtime.clients[0].onerror?.({ code: 0x0203, message: "TLS certificate rejected" })
    runtime.clients[0].onstatechange?.(5)
    expect(ended).toHaveBeenCalledOnce()
    expect(ended).toHaveBeenCalledWith("certificate")
  })

  it("supports per-session remote cursor rendering and reversed wheel direction", async () => {
    const runtime = createSDK()
    const session = new GuacamoleSession(
      new FakeElement() as unknown as HTMLElement,
      new FakeElement() as unknown as HTMLElement,
      new FakeElement() as unknown as HTMLTextAreaElement,
      {
        isActive: () => true,
        isRemoteCursor: () => true,
        isWheelReversed: () => true,
        onActivity: vi.fn(),
        onDisplayResize: vi.fn(),
        onEnded: vi.fn(),
        onReady: vi.fn(),
      },
      {
        authenticate: vi.fn().mockResolvedValue({ authToken: "token", dataSource: "json" }),
        loadSDK: vi.fn().mockResolvedValue(runtime.sdk),
        revoke: vi.fn().mockResolvedValue(undefined),
      },
    )

    await session.connect("Mac Console", "/guacamole/?data=ticket")
    const client = runtime.clients[0]
    client.display.oncursor?.({} as HTMLCanvasElement, 4, 6)
    expect(runtime.mice[0].cursor).toBeUndefined()
    expect(client.display.cursorShown).toBe(false)

    runtime.mice[0].listener?.({ type: "mouseup", state: { x: 10, y: 20, up: true, down: false } })
    expect(client.mouseStates.at(-1)).toEqual({ x: 10, y: 20, up: false, down: true })
    expect(client.display.cursorShown).toBe(false)
  })

  it("holds Caps Lock long enough for VNC-to-HID targets", async () => {
    vi.useFakeTimers()
    const runtime = createSDK()
    const activity = vi.fn()
    const session = new GuacamoleSession(
      new FakeElement() as unknown as HTMLElement,
      new FakeElement() as unknown as HTMLElement,
      new FakeElement() as unknown as HTMLTextAreaElement,
      { isActive: () => true, onActivity: activity, onDisplayResize: vi.fn(), onEnded: vi.fn(), onReady: vi.fn() },
      {
        authenticate: vi.fn().mockResolvedValue({ authToken: "token", dataSource: "json" }),
        loadSDK: vi.fn().mockResolvedValue(runtime.sdk),
        revoke: vi.fn().mockResolvedValue(undefined),
      },
    )

    await session.connect("Mac Console", "/guacamole/?data=ticket")
    expect(session.sendKeys([0xffe5])).toBe(true)
    expect(runtime.clients[0].keyEvents).toEqual([[1, 0xffe5]])
    vi.advanceTimersByTime(149)
    expect(runtime.clients[0].keyEvents).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(runtime.clients[0].keyEvents).toEqual([[1, 0xffe5], [0, 0xffe5]])
    expect(activity).toHaveBeenCalledOnce()
    await session.disconnect()
    vi.useRealTimers()
  })

  it("revokes authentication that resolves after cancellation", async () => {
    const runtime = createSDK()
    let resolveAuth!: (value: { authToken: string; dataSource: string }) => void
    const auth = new Promise<{ authToken: string; dataSource: string }>((resolve) => { resolveAuth = resolve })
    const revoke = vi.fn().mockResolvedValue(undefined)
    const session = new GuacamoleSession(
      new FakeElement() as unknown as HTMLElement,
      new FakeElement() as unknown as HTMLElement,
      new FakeElement() as unknown as HTMLTextAreaElement,
      { isActive: () => true, onActivity: vi.fn(), onDisplayResize: vi.fn(), onEnded: vi.fn(), onReady: vi.fn() },
      {
        authenticate: vi.fn().mockReturnValue(auth),
        loadSDK: vi.fn().mockResolvedValue(runtime.sdk),
        revoke,
      },
    )

    const connecting = session.connect("Atlas Desktop", "/guacamole/?data=ticket")
    await Promise.resolve()
    await session.disconnect()
    resolveAuth({ authToken: "late-token", dataSource: "json" })
    await connecting
    expect(revoke).toHaveBeenCalledWith("late-token")
    expect(runtime.clients).toHaveLength(0)
  })
})

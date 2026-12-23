import koffi from 'koffi'

/**
 * The handful of Windows calls Circe makes.
 *
 * Everything here is what any window manager does: ask where windows are, and
 * ask them to move or to close. Nothing reads what is inside a window.
 */
const user32 = koffi.load('user32.dll')
const dwmapi = koffi.load('dwmapi.dll')
const kernel32 = koffi.load('kernel32.dll')

const RECT = koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' })
void RECT

export interface Edges {
  left: number
  top: number
  right: number
  bottom: number
}

const GetTopWindow = user32.func('intptr_t __stdcall GetTopWindow(intptr_t window)')
const GetWindow = user32.func('intptr_t __stdcall GetWindow(intptr_t window, uint32 which)')
const IsWindow = user32.func('bool __stdcall IsWindow(intptr_t window)')
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(intptr_t window)')
const IsIconic = user32.func('bool __stdcall IsIconic(intptr_t window)')
const IsZoomed = user32.func('bool __stdcall IsZoomed(intptr_t window)')
const IsHungAppWindow = user32.func('bool __stdcall IsHungAppWindow(intptr_t window)')
const GetWindowLong = user32.func('int32 __stdcall GetWindowLongW(intptr_t window, int32 index)')
const GetWindowText = user32.func('int32 __stdcall GetWindowTextW(intptr_t window, _Out_ uint16 *text, int32 most)')
const GetClassName = user32.func('int32 __stdcall GetClassNameW(intptr_t window, _Out_ uint16 *text, int32 most)')
const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr_t window, _Out_ uint32 *pid)')
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(intptr_t window, _Out_ RECT *rect)')
const SetWindowPos = user32.func(
  'bool __stdcall SetWindowPos(intptr_t window, intptr_t after, int32 x, int32 y, int32 width, int32 height, uint32 flags)'
)
const ShowWindowAsync = user32.func('bool __stdcall ShowWindowAsync(intptr_t window, int32 how)')
const PostMessage = user32.func('bool __stdcall PostMessageW(intptr_t window, uint32 message, uintptr_t w, intptr_t l)')
const GetForegroundWindow = user32.func('intptr_t __stdcall GetForegroundWindow()')
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(intptr_t window)')
const GetAsyncKeyState = user32.func('int16 __stdcall GetAsyncKeyState(int32 key)')
const DwmGetRect = dwmapi.func('int32 __stdcall DwmGetWindowAttribute(intptr_t window, uint32 what, _Out_ RECT *value, uint32 size)')
const DwmGetInt = dwmapi.func('int32 __stdcall DwmGetWindowAttribute(intptr_t window, uint32 what, _Out_ int32 *value, uint32 size)')
const OpenProcess = kernel32.func('intptr_t __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)')
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(intptr_t handle)')
const QueryFullProcessImageName = kernel32.func(
  'bool __stdcall QueryFullProcessImageNameW(intptr_t process, uint32 flags, _Out_ uint16 *name, _Inout_ uint32 *size)'
)

const NEXT = 2
const STYLE = -16
const EXSTYLE = -20
const SIZING_BORDER = 0x40000
/** Lets clicks through: somebody else's overlay, not a window. */
const CLICK_THROUGH = 0x20
const TOOL_WINDOW = 0x80
const NO_ACTIVATE = 0x08000000
const FRAME_BOUNDS = 9
const CLOAKED = 14
const NO_SIZE = 0x1
const NO_ORDER = 0x4
const NO_FOCUS = 0x10
const ASYNC = 0x4000
const WM_CLOSE = 0x10
const SHOW_MAXIMISED = 3
const SHOW_MINIMISED = 6
const SHOW_RESTORED = 9
const QUERY_LIMITED = 0x1000

const wide = (call: (buffer: Uint16Array, most: number) => number): string => {
  const buffer = new Uint16Array(512)
  const count = call(buffer, buffer.length)
  return String.fromCharCode(...buffer.subarray(0, Math.max(0, count)))
}

/** Handles of every window that can be seen, the one in front first. */
export function visibleHandles(): number[] {
  const found: number[] = []
  // The order can change underneath us, which could go round for ever.
  for (let handle = GetTopWindow(0) as number, i = 0; handle && i < 5000; handle = GetWindow(handle, NEXT) as number, i++) {
    if (!IsWindowVisible(handle) || IsIconic(handle)) continue
    if ((GetWindowLong(handle, EXSTYLE) & (TOOL_WINDOW | NO_ACTIVATE | CLICK_THROUGH)) !== 0) continue
    // Windows keeps windows of other desktops, and of sleeping apps, "visible".
    const cloaked = [0]
    if (DwmGetInt(handle, CLOAKED, cloaked, 4) === 0 && cloaked[0] !== 0) continue
    found.push(handle)
  }
  return found
}

export const titleOf = (handle: number): string => wide((buffer, most) => GetWindowText(handle, buffer, most) as number)
export const classOf = (handle: number): string => wide((buffer, most) => GetClassName(handle, buffer, most) as number)

export function pidOf(handle: number): number {
  const pid = [0]
  GetWindowThreadProcessId(handle, pid)
  return pid[0]!
}

/** The program's file name, like "notepad.exe". Empty when Windows will not say. */
export function programOf(pid: number): string {
  const process = OpenProcess(QUERY_LIMITED, false, pid) as number
  if (!process) return ''
  try {
    const name = new Uint16Array(1024)
    const size = [name.length]
    if (!QueryFullProcessImageName(process, 0, name, size)) return ''
    return String.fromCharCode(...name.subarray(0, size[0])).split('\\').pop() ?? ''
  } finally {
    CloseHandle(process)
  }
}

/** The edges as Windows counts them, and as they look. They differ by an invisible border. */
export function edgesOf(handle: number): { whole: Edges; seen: Edges } | null {
  const whole = {} as Edges
  const seen = {} as Edges
  if (!IsWindow(handle) || IsIconic(handle) || !IsWindowVisible(handle) || !GetWindowRect(handle, whole)) return null
  return { whole, seen: DwmGetRect(handle, FRAME_BOUNDS, seen, 16) === 0 ? seen : whole }
}

export const exists = (handle: number): boolean => IsWindow(handle) as boolean
export const isSizable = (handle: number): boolean => (GetWindowLong(handle, STYLE) & SIZING_BORDER) !== 0
export const isMaximised = (handle: number): boolean => IsZoomed(handle) as boolean
/** A window that has stopped answering must not be waited on. */
export const isStuck = (handle: number): boolean => IsHungAppWindow(handle) as boolean

export const moveTo = (handle: number, x: number, y: number): boolean =>
  SetWindowPos(handle, 0, x, y, 0, 0, NO_SIZE | NO_ORDER | NO_FOCUS | ASYNC) as boolean

export const placeAt = (handle: number, at: Edges): boolean =>
  SetWindowPos(handle, 0, at.left, at.top, at.right - at.left, at.bottom - at.top, NO_ORDER | NO_FOCUS | ASYNC) as boolean

export const maximise = (handle: number): boolean => ShowWindowAsync(handle, SHOW_MAXIMISED) as boolean
export const minimise = (handle: number): boolean => ShowWindowAsync(handle, SHOW_MINIMISED) as boolean
export const restore = (handle: number): boolean => ShowWindowAsync(handle, SHOW_RESTORED) as boolean
/** The same as pressing its X: it can still ask about unsaved work. */
export const askToClose = (handle: number): boolean => PostMessage(handle, WM_CLOSE, 0, 0) as boolean

export const inFront = (): number => GetForegroundWindow() as number
export const bringToFront = (handle: number): boolean => SetForegroundWindow(handle) as boolean

/** Whether a key is down right now. Only ever asked while a drawing is being made. */
export const isDown = (key: number): boolean => ((GetAsyncKeyState(key) as number) & 0x8000) !== 0

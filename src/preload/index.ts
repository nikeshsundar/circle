import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge } from '../shared/bridge'

const on = <T extends unknown[]>(channel: string, call: (...args: T) => void): void => {
  ipcRenderer.on(channel, (_event, ...args) => call(...(args as T)))
}

const bridge: Bridge = {
  read: (strokes) => ipcRenderer.invoke('read', strokes),
  cast: (strokes) => ipcRenderer.invoke('cast', strokes),
  pending: (is) => ipcRenderer.send('pending', is),
  hover: (is) => ipcRenderer.send('hover', is),
  editing: (is) => ipcRenderer.send('editing', is),
  write: (id, text) => ipcRenderer.send('write', id, text),
  shift: (id, by) => ipcRenderer.send('shift', id, by),
  remove: (id) => ipcRenderer.send('remove', id),
  stop: () => ipcRenderer.send('stop'),
  ready: () => ipcRenderer.send('ready'),
  onDrawing: (call) => on('drawing', call),
  onThings: (call) => on('things', call),
  onFrame: (call) => on('frame', call),
  onSay: (call) => on('say', call),
  onCancel: (call) => on('cancel', call),
  onRing: (call) => on('ring', call)
}

contextBridge.exposeInMainWorld('circe', bridge)

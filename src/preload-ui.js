/* Copyright (c) 2026 The Vanta Authors. SPDX-License-Identifier: MIT */
'use strict';
// Bridge for Vanta's own chrome UI and overlay. Only ui:/ov: channels are reachable,
// plus three fixed extension-toolbar calls (list buttons, click a button, watch for changes).
const { contextBridge, ipcRenderer } = require('electron');

const ok = (ch) => typeof ch === 'string' && /^(ui|ov):/.test(ch);
const EXT_PARTITION = 'persist:vanta';
const crx = (name, ...args) => ipcRenderer.invoke('crx-msg-remote', EXT_PARTITION, name, ...args);

contextBridge.exposeInMainWorld('vanta', {
  send: (ch, ...args) => { if (ok(ch)) ipcRenderer.send(ch, ...args); },
  on: (ch, cb) => {
    if (!ok(ch)) return;
    ipcRenderer.on(ch, (_e, ...args) => cb(...args));
  },
  ext: {
    state: () => crx('browserAction.getState'),
    observe: () => crx('browserAction.addObserver'),
    activate: (d) => crx('browserAction.activate', {
      eventType: d.eventType === 'contextmenu' ? 'contextmenu' : 'click',
      extensionId: String(d.extensionId), tabId: Number(d.tabId), alignment: '',
      anchorRect: { x: +d.anchorRect.x, y: +d.anchorRect.y, width: +d.anchorRect.width, height: +d.anchorRect.height },
    }),
    onUpdate: (cb) => { ipcRenderer.on('browserAction.update', () => cb()); },
  },
});

// Worker thread: listens to the Windows debug output channel (DBWIN) so game log lines arrive
// instantly instead of when Warframe flushes EE.log (which can lag 10-15 s). This is the same
// passive mechanism Sysinternals DebugView uses; it doesn't touch the game's memory.
//
// Adapted from WFHelper (https://github.com/WFHelper/wfhelper, services/dbwinWorker.ts):
//   MIT License, Copyright (c) 2026 WFHelper. See THIRD_PARTY_NOTICES.md.
import { parentPort, workerData } from "node:worker_threads";
import koffi from "koffi";

const kernel32 = koffi.load("kernel32.dll");
const CreateFileMappingW = kernel32.func("CreateFileMappingW", "void *", ["void *", "void *", "uint32", "uint32", "uint32", "str16"]);
const MapViewOfFile = kernel32.func("MapViewOfFile", "void *", ["void *", "uint32", "uint32", "uint32", "size_t"]);
// Win32 BOOL is 4 bytes: always declare it as int32.
const UnmapViewOfFile = kernel32.func("UnmapViewOfFile", "int32", ["void *"]);
const CreateEventW = kernel32.func("CreateEventW", "void *", ["void *", "int32", "int32", "str16"]);
const WaitForSingleObject = kernel32.func("WaitForSingleObject", "uint32", ["void *", "uint32"]);
const SetEvent = kernel32.func("SetEvent", "int32", ["void *"]);
const CloseHandle = kernel32.func("CloseHandle", "int32", ["void *"]);
const GetLastError = kernel32.func("GetLastError", "uint32", []);

const PAGE_READWRITE = 0x04;
const FILE_MAP_READ = 0x0004;
const WAIT_OBJECT_0 = 0;
const ERROR_ALREADY_EXISTS = 183;
const SIZE = 4096;
const INVALID_HANDLE_VALUE = -1n;
// Copy into V8 memory; koffi.view() is not allowed under Electron's memory cage.
const bytesType = koffi.array("uint8", SIZE, "Typed");

const stop = new Int32Array(workerData.stopBuffer);
const wanted = new RegExp(workerData.pattern);

const hMap = CreateFileMappingW(INVALID_HANDLE_VALUE, null, PAGE_READWRITE, 0, SIZE, "DBWIN_BUFFER");
const existed = GetLastError() === ERROR_ALREADY_EXISTS;
if (!hMap) {
  parentPort.postMessage({ type: "error", message: `CreateFileMappingW failed (${GetLastError()})` });
} else if (existed) {
  // Another debug listener (DebugView, Overwolf, another app) owns the channel: don't compete with it.
  CloseHandle(hMap);
  parentPort.postMessage({ type: "busy" });
} else {
  const pBuf = MapViewOfFile(hMap, FILE_MAP_READ, 0, 0, 0);
  const hReady = CreateEventW(null, 0, 1, "DBWIN_BUFFER_READY");
  const hData = CreateEventW(null, 0, 0, "DBWIN_DATA_READY");
  if (!pBuf || !hReady || !hData) {
    parentPort.postMessage({ type: "error", message: `DBWIN setup failed (${GetLastError()})` });
  } else {
    parentPort.postMessage({ type: "ready" });
    try {
      while (Atomics.load(stop, 0) === 0) {
        const r = WaitForSingleObject(hData, 500);
        if (r !== WAIT_OBJECT_0) {
          // Re-arm in case a ready signal was lost, so writers never wait on us.
          SetEvent(hReady);
          continue;
        }
        // The writing program is blocked until we signal READY: copy, then release it immediately.
        const bytes = koffi.decode(pBuf, bytesType);
        SetEvent(hReady);
        const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        let end = buf.indexOf(0, 4);
        if (end < 0) end = SIZE;
        if (end <= 4) continue;
        const msg = buf.toString("utf8", 4, end);
        if (wanted.test(msg)) parentPort.postMessage({ type: "line", pid: buf.readUInt32LE(0), msg });
      }
    } finally {
      SetEvent(hReady);
    }
  }
  if (pBuf) UnmapViewOfFile(pBuf);
  if (hReady) CloseHandle(hReady);
  if (hData) CloseHandle(hData);
  CloseHandle(hMap);
}
parentPort.postMessage({ type: "stopped" });

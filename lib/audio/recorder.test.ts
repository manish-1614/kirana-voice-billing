/**
 * Unit Tests for PcmAudioRecorder — Warm Pipeline, Pre-Roll Buffer, Tail & Flush Handshake
 */

import { PcmAudioRecorder, RELEASE_TAIL_MS } from './recorder';

function assert(condition: boolean, msg: string) {
  if (!condition) {
    throw new Error(`FAIL: ${msg}`);
  }
}

// Mock Web Audio API environment for Node.js test execution
class MockAudioWorkletPort {
  public onmessage: ((event: { data: any }) => void) | null = null;
  public postedMessages: any[] = [];

  postMessage(data: any) {
    this.postedMessages.push(data);
    if (data === 'flush' && this.onmessage) {
      // Simulate worklet flushing remaining chunk and then sending ack
      const remainingBuffer = new ArrayBuffer(1600); // 50ms of audio
      this.onmessage({ data: { type: 'chunk', data: remainingBuffer } });
      setTimeout(() => {
        if (this.onmessage) {
          this.onmessage({ data: { type: 'flushed' } });
        }
      }, 20);
    }
  }
}

class MockAudioWorkletNode {
  public port = new MockAudioWorkletPort();
  connect() {}
  disconnect() {}
}

class MockAnalyserNode {
  fftSize = 256;
  frequencyBinCount = 128;
  connect() {}
  disconnect() {}
  getByteFrequencyData(arr: Uint8Array) {
    arr.fill(32);
  }
}

class MockMediaStreamTrack {
  stopCalled = false;
  label: string;
  deviceId: string;
  constructor(label = 'Default Microphone', deviceId = 'default') {
    this.label = label;
    this.deviceId = deviceId;
  }
  stop() {
    this.stopCalled = true;
  }
  getSettings() {
    return { deviceId: this.deviceId };
  }
}

class MockMediaStream {
  tracks: MockMediaStreamTrack[];
  constructor(label = 'Default Microphone', deviceId = 'default') {
    this.tracks = [new MockMediaStreamTrack(label, deviceId)];
  }
  getTracks() {
    return this.tracks;
  }
  getAudioTracks() {
    return this.tracks;
  }
}

class MockAudioContext {
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  audioWorklet = {
    addModule: async () => Promise.resolve(),
  };
  async resume() {
    this.state = 'running';
  }
  async close() {
    this.state = 'closed';
  }
  createAnalyser() {
    return new MockAnalyserNode();
  }
  createMediaStreamSource() {
    return { connect() {}, disconnect() {} };
  }
}

// Setup globals before running tests
let getUserMediaCallCount = 0;

function setupMockBrowser() {
  getUserMediaCallCount = 0;
  (globalThis as any).window = {
    AudioContext: MockAudioContext,
    location: { search: '' },
  };
  (globalThis as any).document = {
    visibilityState: 'visible',
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      mediaDevices: {
        getUserMedia: async (constraints?: any) => {
          getUserMediaCallCount++;
          const requestedId = constraints?.audio?.deviceId?.exact || 'default';
          const label = requestedId === 'usb-counter-mic' ? 'USB Counter Mic' : 'Default Microphone';
          return new MockMediaStream(label, requestedId);
        },
        enumerateDevices: async () => {
          return [
            { kind: 'audioinput', deviceId: 'default', label: 'Default Microphone' },
            { kind: 'audioinput', deviceId: 'usb-counter-mic', label: 'USB Counter Mic' },
            { kind: 'videoinput', deviceId: 'webcam-1', label: 'Facecam' },
          ];
        },
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    },
    configurable: true,
    writable: true,
  });
  (globalThis as any).AudioWorkletNode = MockAudioWorkletNode;
  (globalThis as any).requestAnimationFrame = (cb: any) => setTimeout(cb, 16);
}

export async function runRecorderTests() {
  console.log('\n--- Running PcmAudioRecorder Test Suite ---');
  setupMockBrowser();

  const recorder = new PcmAudioRecorder();

  // Test 1: First start initializes warm audio graph
  console.log('Testing Test 1: Single warm initialization...');
  const receivedChunks1: ArrayBuffer[] = [];
  await recorder.start((chunk) => {
    receivedChunks1.push(chunk);
  });

  assert(recorder.active === true, 'Recorder should be active after start');
  assert(recorder.warm === true, 'Recorder should be warm after start');
  assert(getUserMediaCallCount === 1, 'getUserMedia should be called exactly once');
  console.log('✅ Test 1 Passed: Initialized audio pipeline.');

  // Test 2: Release captures tail and deterministic flush
  console.log('Testing Test 2: Release tail and deterministic flush...');
  const stopStart = Date.now();
  const telemetry = await recorder.stop();
  const stopDuration = Date.now() - stopStart;

  assert(recorder.active === false, 'Recorder should be inactive after stop');
  assert(recorder.warm === true, 'Audio pipeline must remain warm after stop');
  assert(stopDuration >= RELEASE_TAIL_MS, `Stop duration (${stopDuration}ms) must include RELEASE_TAIL_MS (${RELEASE_TAIL_MS}ms)`);
  assert(typeof telemetry.audioMsSent === 'number', 'Telemetry must return audioMsSent');
  console.log(`✅ Test 2 Passed: Stop executed with ${stopDuration}ms tail & flush handshake.`);

  // Test 3: Second press does NOT call getUserMedia again (Warm stream)
  console.log('Testing Test 3: Second press warm reuse...');
  const receivedChunks2: ArrayBuffer[] = [];
  await recorder.start((chunk) => {
    receivedChunks2.push(chunk);
  });

  assert(getUserMediaCallCount === 1, 'getUserMedia must NOT be called again on subsequent presses');
  assert(recorder.active === true, 'Recorder is active again');
  console.log('✅ Test 3 Passed: Stream re-used with zero re-init delay.');

  // Test 4: Pre-roll buffer accumulation while idle
  console.log('Testing Test 4: Pre-roll buffer prepending...');
  await recorder.stop();

  // Simulate audio chunks arriving while recorder is idle (100ms chunks = 3200 bytes)
  const workletNode = (recorder as any).workletNode as MockAudioWorkletNode;
  const chunk1 = new ArrayBuffer(3200);
  const chunk2 = new ArrayBuffer(3200);
  workletNode.port.onmessage!({ data: { type: 'chunk', data: chunk1 } });
  workletNode.port.onmessage!({ data: { type: 'chunk', data: chunk2 } });

  // Now start recording: pre-roll chunks should be prepended immediately
  const prependedChunks: ArrayBuffer[] = [];
  await recorder.start((chunk) => {
    prependedChunks.push(chunk);
  });

  assert(prependedChunks.length >= 2, `Expected at least 2 pre-roll chunks flushed, got ${prependedChunks.length}`);
  const prerollMs = (recorder as any).prerollBytesSentInTurn / 32;
  assert(prerollMs === 200, `Expected 200ms of pre-roll flushed, got ${prerollMs}ms`);
  console.log('✅ Test 4 Passed: Pre-roll buffer captured and prepended initial audio.');

  // Test 5: Immediate cancel stops immediately without release tail
  console.log('Testing Test 5: Immediate cancel...');
  await recorder.start(() => {});
  assert(recorder.active === true, 'Recorder should be active before cancel');
  const cancelStart = Date.now();
  recorder.cancel();
  const cancelDuration = Date.now() - cancelStart;
  assert(recorder.active === false, 'Recorder should be inactive immediately after cancel');
  assert(cancelDuration < 50, `Cancel must not await release tail (took ${cancelDuration}ms)`);
  assert(recorder.warm === true, 'Audio pipeline must remain warm after cancel');
  // Verify next turn can start normally
  await recorder.start(() => {});
  assert(recorder.active === true, 'Next turn starts cleanly after cancel');
  await recorder.stop();
  console.log('✅ Test 5 Passed: Immediate cancel tears down turn cleanly without release tail delay.');

  // Test 6: Destroy tears down pipeline
  console.log('Testing Test 6: Destroy pipeline cleanup...');
  recorder.destroy();
  assert(recorder.warm === false, 'Recorder should not be warm after destroy');
  console.log('✅ Test 6 Passed: Clean pipeline teardown.');

  // Test 7: Microphone device enumeration & switching
  console.log('Testing Test 7: Device enumeration & switching...');
  const devices = await PcmAudioRecorder.getAudioInputDevices();
  assert(devices.length === 2, `Expected 2 audioinput devices, got ${devices.length}`);
  assert(devices[1].deviceId === 'usb-counter-mic', 'Second device should be usb-counter-mic');

  const rec2 = new PcmAudioRecorder();
  await rec2.init('default');
  assert(rec2.getActiveDeviceId() === 'default', 'Active device should be default');
  assert(rec2.getActiveDeviceLabel() === 'Default Microphone', 'Active label should be Default Microphone');

  await rec2.switchDevice('usb-counter-mic');
  assert(rec2.getActiveDeviceId() === 'usb-counter-mic', 'Active device should be usb-counter-mic after switch');
  assert(rec2.getActiveDeviceLabel() === 'USB Counter Mic', 'Active label should update to USB Counter Mic');
  rec2.destroy();
  console.log('✅ Test 7 Passed: Microphone device enumeration and seamless switching verified.');

  console.log('\n🎉 ALL 7 RECORDER TESTS PASSED SUCCESSFULLY!');
}

// Direct execution support
if (require.main === module) {
  runRecorderTests().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

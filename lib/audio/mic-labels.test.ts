/**
 * Kirana Voice Billing — Microphone Label Formatter Tests
 * 
 * Verifies Stage 11 requirements:
 * 1. Default device always labeled as "System Default"
 * 2. Conservative matching for Bluetooth, Headset, and USB devices
 * 3. Safe fallback for blank/missing labels without false hardware claims
 * 4. Preservation of deviceId and original label as secondary text
 */

import assert from 'assert';
import { formatMicrophoneLabel } from './mic-labels';

function runTests() {
  console.log('\n--- Running Microphone Label Formatter Tests ---\n');

  // Test 1: Default deviceId
  const t1 = formatMicrophoneLabel({ deviceId: 'default', label: 'Default - Microphone (Realtek Audio)' });
  assert.strictEqual(t1.displayLabel, 'System Default');
  assert.strictEqual(t1.category, 'default');
  assert(t1.secondaryLabel?.includes('Realtek Audio'));
  console.log('✅ Test 1 Passed: default deviceId formatted as "System Default".');

  // Test 2: Blank / missing label (e.g. before mic permissions granted)
  const t2a = formatMicrophoneLabel({ deviceId: 'opaque-1', label: '' }, 0);
  assert.strictEqual(t2a.displayLabel, 'Default Microphone');
  assert.strictEqual(t2a.category, 'generic');

  const t2b = formatMicrophoneLabel({ deviceId: 'opaque-2', label: '' }, 2);
  assert.strictEqual(t2b.displayLabel, 'Microphone 3');
  assert.strictEqual(t2b.category, 'generic');
  console.log('✅ Test 2 Passed: Blank labels format safely without false hardware claims.');

  // Test 3: Bluetooth devices
  const t3a = formatMicrophoneLabel({ deviceId: 'bt-1', label: 'Bluetooth Hands-free Audio' });
  assert(t3a.displayLabel.startsWith('Bluetooth'));
  assert.strictEqual(t3a.category, 'bluetooth');
  assert.strictEqual(t3a.secondaryLabel, 'Bluetooth Hands-free Audio');

  const t3b = formatMicrophoneLabel({ deviceId: 'bt-2', label: "AirPods Pro - Find My" });
  assert.strictEqual(t3b.category, 'bluetooth');
  assert(t3b.displayLabel.includes('AirPods Pro'));
  console.log('✅ Test 3 Passed: Bluetooth devices recognized and formatted cleanly.');

  // Test 4: Headset / Headphone microphones
  const t4 = formatMicrophoneLabel({ deviceId: 'hs-1', label: 'Headset Microphone (Plantronics Blackwire 3220 Series)' });
  assert(t4.displayLabel.startsWith('Headphone Mic'));
  assert.strictEqual(t4.category, 'headset');
  assert(t4.displayLabel.includes('Plantronics'));
  console.log('✅ Test 4 Passed: Wired headset recognized and formatted as "Headphone Mic".');

  // Test 5: USB Microphones
  const t5 = formatMicrophoneLabel({ deviceId: 'usb-1', label: 'USB PnP Audio Device' });
  assert(t5.displayLabel.startsWith('USB Mic'));
  assert.strictEqual(t5.category, 'usb');
  console.log('✅ Test 5 Passed: USB microphone formatted as "USB Mic".');

  // Test 6: Built-in / System array
  const t6 = formatMicrophoneLabel({ deviceId: 'sys-1', label: 'Microphone Array (Intel Smart Sound Technology)' });
  assert.strictEqual(t6.displayLabel, 'System Mic');
  assert.strictEqual(t6.category, 'system');
  console.log('✅ Test 6 Passed: Internal microphone array recognized as "System Mic".');

  // Test 7: Generic unknown brand
  const t7 = formatMicrophoneLabel({ deviceId: 'gen-1', label: 'Shure MV7' });
  assert.strictEqual(t7.displayLabel, 'Shure MV7');
  assert.strictEqual(t7.category, 'generic');
  console.log('✅ Test 7 Passed: Unknown brand preserves readable name without false claims.');

  console.log('\n🎉 ALL 7 MIC LABEL TESTS PASSED SUCCESSFULLY!\n');
}

runTests();

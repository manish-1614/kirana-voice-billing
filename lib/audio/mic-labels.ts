/**
 * Kirana Voice Billing — Human-Friendly Microphone Labels
 * 
 * Formats raw browser/OS MediaDeviceInfo labels into clean, readable counter names:
 * "System Default", "Headphone Mic", "Bluetooth <device>", "USB Mic", or "System Mic".
 * Preserves the raw deviceId for switching and exposes raw label as secondary text.
 * Stage 11 (HLD).
 */

export interface FormattedMicLabel {
  deviceId: string;
  displayLabel: string;
  secondaryLabel?: string;
  category: 'default' | 'bluetooth' | 'headset' | 'usb' | 'system' | 'generic';
}

/**
 * Pure display-label formatter for microphone devices.
 * Normalizes OS/browser labels into human-friendly names.
 */
export function formatMicrophoneLabel(
  device: { deviceId: string; label?: string },
  index: number = 0
): FormattedMicLabel {
  const rawLabel = (device?.label || '').trim();
  const deviceId = device?.deviceId || '';
  const lowerLabel = rawLabel.toLowerCase();

  // 1. Default system input (always identified as "System Default")
  if (deviceId === 'default' || lowerLabel.startsWith('default') || lowerLabel === 'communications') {
    const match = rawLabel.match(/\(([^)]+)\)/);
    const subName = match ? match[1].trim() : '';
    return {
      deviceId,
      displayLabel: 'System Default',
      secondaryLabel: subName || (rawLabel && rawLabel !== 'Default' ? rawLabel : undefined),
      category: 'default',
    };
  }

  // 2. Blank or missing label (e.g. before getUserMedia permission is granted)
  if (!rawLabel) {
    return {
      deviceId,
      displayLabel: index === 0 ? 'Default Microphone' : `Microphone ${index + 1}`,
      secondaryLabel: deviceId ? `ID: ${deviceId.slice(0, 8)}...` : undefined,
      category: 'generic',
    };
  }

  // 3. Bluetooth devices
  if (
    lowerLabel.includes('bluetooth') ||
    /\bbt\b/.test(lowerLabel) ||
    lowerLabel.includes('airpods') ||
    lowerLabel.includes('galaxy buds') ||
    lowerLabel.includes('freebuds') ||
    lowerLabel.includes('hands-free')
  ) {
    let cleanName = rawLabel
      .replace(/bluetooth/gi, '')
      .replace(/hands-free\s*(ag\s*audio)?/gi, '')
      .replace(/audio/gi, '')
      .replace(/[()\-–—]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      deviceId,
      displayLabel: cleanName ? `Bluetooth (${cleanName})` : 'Bluetooth Mic',
      secondaryLabel: rawLabel,
      category: 'bluetooth',
    };
  }

  // 4. Headset / Headphones / Earphones
  if (
    lowerLabel.includes('headset') ||
    lowerLabel.includes('headphone') ||
    lowerLabel.includes('earphone')
  ) {
    let cleanName = rawLabel
      .replace(/headset/gi, '')
      .replace(/headphone/gi, '')
      .replace(/earphone/gi, '')
      .replace(/microphone/gi, '')
      .replace(/[()\-–—]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      deviceId,
      displayLabel: cleanName ? `Headphone Mic (${cleanName})` : 'Headphone Mic',
      secondaryLabel: rawLabel,
      category: 'headset',
    };
  }

  // 5. USB Microphone
  if (lowerLabel.includes('usb')) {
    let cleanName = rawLabel
      .replace(/usb/gi, '')
      .replace(/audio\s*device/gi, '')
      .replace(/microphone/gi, '')
      .replace(/[()\-–—]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    return {
      deviceId,
      displayLabel: cleanName ? `USB Mic (${cleanName})` : 'USB Mic',
      secondaryLabel: rawLabel,
      category: 'usb',
    };
  }

  // 6. Built-in / System microphone (Array, Internal, Built-in, Realtek, Intel)
  if (
    lowerLabel.includes('array') ||
    lowerLabel.includes('internal') ||
    lowerLabel.includes('built-in') ||
    lowerLabel.includes('realtek') ||
    lowerLabel.includes('intel')
  ) {
    return {
      deviceId,
      displayLabel: 'System Mic',
      secondaryLabel: rawLabel,
      category: 'system',
    };
  }

  // 7. General fallback: keep readable label as display label
  return {
    deviceId,
    displayLabel: rawLabel,
    secondaryLabel: undefined,
    category: 'generic',
  };
}

export const ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
];

export function preferVp8(pc: RTCPeerConnection): void {
  const Sender = window.RTCRtpSender;
  if (!Sender || typeof Sender.getCapabilities !== "function") return;
  const capabilities = Sender.getCapabilities("video");
  if (!capabilities || !capabilities.codecs) return;
  const vp8 = capabilities.codecs.filter(
    (codec) => codec.mimeType.toLowerCase() === "video/vp8",
  );
  if (vp8.length === 0) return;
  const rest = capabilities.codecs.filter(
    (codec) => codec.mimeType.toLowerCase() !== "video/vp8",
  );
  for (const transceiver of pc.getTransceivers()) {
    if (transceiver.sender.track?.kind !== "video") continue;
    try {
      transceiver.setCodecPreferences([...vp8, ...rest]);
    } catch {
      // Safari может не поддерживать setCodecPreferences для transceiver
    }
  }
}

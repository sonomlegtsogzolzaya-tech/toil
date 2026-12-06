import { createHash } from 'node:crypto';

export const modelFile = 'wespeaker-resnet34.onnx';
export const modelUrl =
  'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/wespeaker_en_voxceleb_resnet34.onnx';
export const modelBytes = 26534365;
export function validModel(bytes) {
  return (
    bytes.length === modelBytes &&
    createHash('sha256').update(bytes).digest('hex') ===
      '5ef208a9da1453335308a6b6f4e6dfbd7e183a38b604de0a57664f45d257fe94'
  );
}

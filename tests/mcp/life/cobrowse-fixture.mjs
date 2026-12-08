import captures from '../../../contracts/v2/owner-capture.fixtures.json' with {type:'json'};

export const owner = '10000000-0000-4000-8000-000000000001';
export const client = '20000000-0000-4000-8000-000000000002';
export const device = '30000000-0000-4000-8000-000000000003';
export const authSession = '40000000-0000-4000-8000-000000000004';
export const session = captures.valid[0].session_id;
export const captureId = captures.valid[0].capture_id;
export const capturePath = owner+'/'+captureId;
export const textCapture = captures.valid[1];

// Synthetic 2×1 baseline JPEG of two uniform pixels, with no Exif.
export const jpegBase64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAABAAIDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/8QAFQEBAQAAAAAAAAAAAAAAAAAAAwT/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCQAQhf/9k=';
export const jpeg = Buffer.from(jpegBase64,'base64');
export const imageCapture = {...textCapture,image:{
  blob:capturePath,mime:'image/jpeg',width:2,height:1,bytes:jpeg.length,redactions:[],
}};

export function oversizedFrame() {
  const bytes = Buffer.from(jpeg);
  const sof = bytes.indexOf(Buffer.of(0xff,0xc0));
  bytes.writeUInt16BE(1601,sof+7);
  return bytes;
}

export function jpegWithoutScanData() {
  const scan = jpeg.indexOf(Buffer.of(0xff,0xda));
  const dataStart = scan+2+jpeg.readUInt16BE(scan+2);
  return Buffer.concat([jpeg.subarray(0,dataStart),jpeg.subarray(-2)]);
}

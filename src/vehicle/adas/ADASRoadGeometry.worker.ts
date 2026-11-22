import { ADAS_GEOMETRY_PROTOCOL, compileADASRoadGeometry } from './ADASRoadGeometry';

const scope = self as unknown as {
  onmessage: (event: MessageEvent) => void;
  postMessage: (value: unknown, transfers: Transferable[]) => void;
};
scope.onmessage = ({ data }) => {
  if (data.protocol !== ADAS_GEOMETRY_PROTOCOL) return;
  const geometry = (data.xz as Float64Array[]).map(compileADASRoadGeometry);
  scope.postMessage({ protocol: ADAS_GEOMETRY_PROTOCOL, version: data.version, index: data.index, geometry }, geometry.map(value => value.buffer));
};

import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import rigURL from './assets/suspension-rig.glb?url';

const nodeNames = ['BeltFrame', 'RollerLeft', 'RollerRight', 'HolderFrame', 'WheelRim',
  'BrakeRotor', 'BrakeCaliper', 'TireCarcass', 'DamperShell', 'StrutShell', 'ForgedArm'];

export async function loadRigModel() {
  const { scene } = await new GLTFLoader().loadAsync(rigURL);
  scene.updateMatrixWorld(true);
  const nodes = new Map(nodeNames.map(name => {
    const node = scene.getObjectByName(name);
    if (!node?.children.some(child => child.isMesh || child.children.some(part => part.isMesh))) {
      throw new Error(`3D 모델의 필수 파츠가 없습니다. (${name})`);
    }
    return [name, node];
  }));
  return {
    url: rigURL,
    instantiate(name, parent) {
      const node = nodes.get(name).clone(true);
      node.traverse(child => {
        if (!child.isMesh) return;
        child.geometry = child.geometry.clone();
        child.castShadow = true;
        child.receiveShadow = true;
      });
      parent.add(node);
      return node;
    },
    tireGeometry(radius, widthScale) {
      let mesh;
      nodes.get('TireCarcass').traverse(child => { if (child.isMesh) mesh = child; });
      return mesh.geometry.clone().applyMatrix4(mesh.matrixWorld).scale(radius / .34, radius / .34, widthScale);
    },
  };
}

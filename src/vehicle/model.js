import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { byId, components, isRearDoor } from './catalog.js';

const paint = 0xa3adb8, dark = 0x1c2025, trim = 0x2a2e33, metal = 0x8999a5, chrome = 0xc9d0d5, glass = 0x2b4150;
const lens = 0xc9d6de, red = 0xa8141f, amber = 0xf09a2a, steel = 0x24292f;
const sideX = { left: -1, right: 1 };

// Fox 2003–2009 (BR): 3,83 × 1,64 × 1,54 m, entre-eixos 2,465 m, pneu 175/70 R14. Escala ≈ 1,07 unidade/m.
const axleZ = { front: 1.30, rear: -1.34 };
const WY = .317, ARCH = .385, TRACK = .765;
const clamp01 = t => Math.min(1, Math.max(0, t));
const lerp = (a, b, t) => a + (b - a) * t;
const belt = z => 1.085 + .045 * clamp01((.9 - z) / 2.7);
const ROOF = 1.6;
const hoodEdge = z => 1.085 - (z - .92) / 1.06 * .19;
const glassX = y => .81 - (y - 1.085) / .53 * .165;
const aEdge = y => .9 - (y - 1.085) / .53 * .86;
const cEdge = y => -1.1 + (y - 1.13) * .3;
const hatchHalf = y => y < 1.14 ? .54 : .66 - .06 * clamp01((y - 1.14) / .46);
function halfWidth(y, z) {
  const t = Math.min(1.1, Math.abs(y - .66) / .425);
  let w = .875 - .065 * t * t;
  for (const a of [1.30, -1.34]) w += .012 * Math.exp(-(((z - a) / .45) ** 2)) * clamp01((.95 - y) / .3);
  if (z > 1.5) w -= .17 * ((z - 1.5) / .58) ** 2;
  if (z < -1.5) w -= .13 * ((-1.5 - z) / .48) ** 2;
  return w;
}
function corner(y, zAt) {
  let x = .8;
  for (let i = 0; i < 8; i++) x = halfWidth(y, zAt(x, y));
  return x;
}
function superellipse(cx, cy, a, b, p, tilt, angle, r) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const x = Math.sign(c) * Math.abs(c) ** (2 / p) * a * r, y = Math.sign(s) * Math.abs(s) ** (2 / p) * b * r;
  return [cx + x * Math.cos(tilt) - y * Math.sin(tilt), cy + x * Math.sin(tilt) + y * Math.cos(tilt)];
}
function arch(z) {
  for (const a of Object.values(axleZ)) {
    const d = z - a;
    if (Math.abs(d) < ARCH) return .3 + Math.sqrt(ARCH * ARCH - d * d);
  }
  return .3;
}
const sideBottom = z => Math.max(arch(z), z > axleZ.front + .214 || z < axleZ.rear - .214 ? .62 : .3);
const archEdge = (y, axle, dir) => axle + dir * Math.sqrt(Math.max(0, ARCH * ARCH - Math.max(0, y - .3) ** 2));
const zFront = (x, y) => 2.09 - .2 * (Math.abs(x) / .84) ** 2.4 - (y < .62 ? .35 * Math.max(0, .36 - y) : .3 * (y - .62));
function zRear(y) {
  if (y < .64) return -1.98 + .3 * Math.max(0, .36 - y);
  if (y < 1.13) return lerp(-1.94, -1.875, (y - .64) / .49);
  return lerp(-1.875, -1.63, (y - 1.13) / .47);
}
const zBack = (x, y) => zRear(y) + .17 * (Math.abs(x) / .84) ** 2.6;
function cornerPoint(sign, y, t) {
  const xs = y < belt(-1.8) ? halfWidth(y, -1.8) : glassX(y), hh = hatchHalf(y);
  const z0 = Math.max(-1.8, zBack(xs, y) + .17);
  const p = [[xs, z0], [xs, zBack(xs, y)], [hh, zBack(hh, y)]];
  const u = 1 - t, x = u*u*p[0][0] + 2*u*t*p[1][0] + t*t*p[2][0], z = u*u*p[0][1] + 2*u*t*p[1][1] + t*t*p[2][1];
  return [sign * x, y, z];
}
// Pacotes mecânicos foram desenhados para a carroceria antiga; estes deslocamentos os mantêm dentro da nova.
const shifts = [
  [/^(engine|cooling)\.|^brakes\.fluid/, [0, -.1, .1]],
  [/^(interior|electrical|underbody)\./, [0, -.12, 0]],
  [/^suspension\.(front|driveshafts|cv_joints)$/, [0, -.05, .12]],
  [/^suspension\.steering$/, [0, -.08, .1]],
  [/^suspension\.rear$/, [0, -.05, -.07]],
  [/^suspension\.(bushings|shock|spring)/, [0, -.05, 0]]
];
const packageShift = id => shifts.find(([pattern]) => pattern.test(id))?.[1];
const VW_LOGO = [[[-.034, .048], [0, -.012]], [[0, -.012], [.034, .048]], [[-.05, .02], [-.025, -.045]], [[-.025, -.045], [0, 0]], [[0, 0], [.025, -.045]], [[.025, -.045], [.05, .02]]];
const roofY = (x, w) => ROOF + .065 * (1 - (x / w) ** 2);

export function makeFox(sideDoors = 4) {
  const root = new T.Group(), parts = new Map(), hinges = new Map();
  const twoDoors = sideDoors === 2;
  const frontDoorEnd = twoDoors ? -.5 : -.2;
  function part(id, factory, hinge) {
    const shift = packageShift(id);
    const component = byId.get(id);
    const pivot = new T.Group();
    const group = new T.Group();
    group.name = component.meshes[0];
    if (hinge) {
      pivot.position.set(...hinge.point);
      group.position.copy(pivot.position).negate();
      hinges.set(id, { pivot, ...hinge });
    }
    if (shift) group.position.add(new T.Vector3(...shift));
    pivot.add(group); root.add(pivot);
    const meshes = [];
    function mesh(geometry, color, position, rotation) {
      const object = new T.Mesh(geometry, new T.MeshStandardMaterial({
        color, roughness: color === paint ? .44 : color === chrome ? .3 : color === glass ? .12 : .62, metalness: color === paint ? .35 : color === chrome ? .75 : .15,
        side: T.DoubleSide
      }));
      object.position.set(...position);
      if (rotation) object.rotation.set(...rotation);
      object.userData.componentId = id;
      group.add(object); meshes.push(object);
      return object;
    }
    const box = (position, size, color = dark, rotation) => mesh(new T.BoxGeometry(...size), color, position, rotation);
    const cylinder = (position, diameter, depth, color = metal, axis = 'y') => mesh(
      new T.CylinderGeometry(diameter / 2, diameter / 2, depth, 24), color, position,
      axis === 'x' ? [0, 0, Math.PI / 2] : axis === 'z' ? [Math.PI / 2, 0, 0] : null
    );
    const ring = (position, radius, tube, color = dark, axis = 'x') => mesh(
      new T.TorusGeometry(radius, tube, 12, 40), color, position,
      axis === 'x' ? [0, Math.PI / 2, 0] : axis === 'y' ? [Math.PI / 2, 0, 0] : null
    );
    const ball = (position, size, color = metal) => {
      const sphere = mesh(new T.SphereGeometry(1, 20, 12), color, position);
      sphere.scale.set(...size);
    };
    function panel(points, color = paint) {
      const geometry = new T.BufferGeometry();
      const center = new T.Vector3();
      for (const p of points) center.add(new T.Vector3(...p));
      center.divideScalar(points.length);
      geometry.setAttribute('position', new T.Float32BufferAttribute([...center.toArray(), ...points.flat()], 3));
      geometry.setIndex(points.flatMap((_, i) => [0, i + 1, (i + 1) % points.length + 1]));
      geometry.computeVertexNormals();
      mesh(geometry, color, [0, 0, 0]);
    }
    function grid(nu, nv, at, color = paint) {
      const positions = [], index = [];
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) positions.push(...at(i / nu, j / nv));
      for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
        const a = j * (nu + 1) + i, c = a + nu + 1;
        index.push(a, c, a + 1, a + 1, c, c + 1);
      }
      const geometry = new T.BufferGeometry();
      geometry.setAttribute('position', new T.Float32BufferAttribute(positions, 3));
      geometry.setIndex(index);
      geometry.computeVertexNormals();
      mesh(geometry, color, [0, 0, 0]);
    }
    function tube(points, radius, color = dark) {
      const path = new T.CatmullRomCurve3(points.map(p => new T.Vector3(...p)));
      mesh(new T.TubeGeometry(path, Math.max(6, points.length * 3), radius, 8), color, [0, 0, 0]);
    }
    factory({ box, cylinder, ring, ball, panel, grid, tube });
    if (meshes.length > 1) {
      const byColor = new Map();
      for (const mesh of meshes) {
        const key = mesh.material.color.getHex();
        if (!byColor.has(key)) byColor.set(key, []);
        byColor.get(key).push(mesh);
      }
      meshes.length = 0;
      for (const objects of byColor.values()) {
        const [first, ...rest] = objects;
        if (!rest.length) {
          meshes.push(first);
          continue;
        }
        for (const object of objects) {
          object.updateMatrix();
          object.geometry.applyMatrix4(object.matrix);
          object.geometry.deleteAttribute('uv');
          group.remove(object);
        }
        const geometry = mergeGeometries(objects.map(object => object.geometry));
        for (const object of objects) object.geometry.dispose();
        for (const object of rest) object.material.dispose();
        const merged = new T.Mesh(geometry, first.material);
        merged.userData.componentId = id;
        group.add(merged);
        meshes.push(merged);
      }
    }
    parts.set(id, { component, pivot, group, meshes, home: pivot.position.clone() });
  }

  const hoodHinge = { point: [0, 1.085, .92], axis: 'x', angle: -1.0 };
  part('exterior.hood', ({ grid }) => grid(28, 18, (u, v) => {
    const z0 = lerp(.925, 1.99, v), y0 = hoodEdge(z0), hw = halfWidth(y0, z0) - .012, x = (u * 2 - 1) * hw;
    const y = y0 + .05 * (1 - (x / hw) ** 2) - .025 * v ** 3;
    return [x, y, Math.min(z0, zFront(x, y0) - .006)];
  }), hoodHinge);
  part('exterior.washer_nozzles', ({ ball }) => {
    for (const x of [-.34, .34]) ball([x, hoodEdge(1.0) + .035, 1.0], [.026, .013, .02], dark);
  }, hoodHinge);

  const wsHalf = t => lerp(.815, .66, t);
  const windshieldAt = (u, v) => {
    const w = wsHalf(v), x = (u * 2 - 1) * w, bulge = .03 * (1 - (x / w) ** 2);
    return [x, lerp(1.09, roofY(x, w), v), lerp(.9, .04, v) + bulge];
  };
  part('exterior.windshield', ({ grid }) => grid(20, 8, windshieldAt, glass));
  part('exterior.roof', ({ grid, tube }) => {
    const w = glassX(ROOF);
    grid(24, 18, (u, v) => {
      const x = (u * 2 - 1) * w;
      return [x, roofY(x, w) - .02 * v ** 6, lerp(.04 + .03 * (1 - (x / w) ** 2), -1.6, v)];
    });
    for (const s of [-1, 1]) {
      tube([[s * .83, 1.085, .9], [s * .745, 1.35, .47], [s * w, ROOF + .005, .04]], .032, paint);
      tube([[s * w, ROOF + .005, .04], [s * (w + .004), ROOF + .008, -.8], [s * w, ROOF - .005, -1.58]], .022, paint);
    }
  });
  part('exterior.wiper.front', ({ tube }) => {
    for (const x of [-.48, .1]) tube([[x, 1.1, .885], [x + .18, 1.13, .84], [x + .44, 1.15, .81]], .012);
  });

  const hatch = { point: [0, ROOF, -1.6], axis: 'x', angle: 1.15 };
  part('exterior.trunk', ({ grid, box, ring, tube }) => {
    grid(20, 10, (u, v) => {
      const y = lerp(.64, 1.135, v), hh = hatchHalf(y), x = (u * 2 - 1) * hh;
      return [x, y, zBack(x, y) - .004];
    });
    grid(12, 2, (u, v) => {
      const y = lerp(1.565, ROOF + .02, v), hh = hatchHalf(y) + .02 * v, x = (u * 2 - 1) * hh;
      return [x, y, zBack(x, Math.min(y, 1.6)) - .012 - .05 * v];
    });
    const ly = .99, lz = zBack(0, ly) - .012, scale = .95;
    ring([0, ly, lz], .06, .008, chrome, 'z');
    for (const [a, b] of VW_LOGO) tube([[a[0] * scale, ly + a[1] * scale, lz - .002], [b[0] * scale, ly + b[1] * scale, lz - .002]], .005, chrome);
    box([.36, .99, zBack(.36, .99) - .008], [.08, .022, .006], chrome);
    box([-.36, .99, zBack(.36, .99) - .008], [.11, .022, .006], chrome);
    box([0, .9, zBack(0, .9) - .008], [.03, .03, .012], dark);
    grid(20, 1, (u, v) => {
      const y = lerp(.64, .655, v), x = (u * 2 - 1) * hatchHalf(y);
      return [x, y, zBack(x, y) - .007];
    }, dark);
  }, hatch);
  part('exterior.window.rear', ({ grid }) => grid(24, 6, (u, v) => {
    const a = u * Math.PI * 2, [px, py] = superellipse(0, 1.355, .61, .2, 4.5, 0, a, v);
    const y = Math.min(1.575, py), x = px * (1 - .08 * (y - 1.15));
    return [x, y, zBack(x, y) - .006];
  }, glass), hatch);
  part('exterior.wiper.rear', ({ tube }) => {
    const z = y => zBack(0, y) - .02;
    tube([[0, 1.16, z(1.16)], [-.18, 1.2, z(1.2)], [-.42, 1.24, z(1.24)]], .012);
  }, hatch);

  const frontX = y => corner(y, zFront);
  const onNose = (x, y, out) => [x, y, zFront(x, y) + out];
  part('exterior.bumper.front', ({ grid, box, ring, tube }) => {
    const topY = x => hoodEdge(1.99) + .05 * (1 - (x / frontX(.9)) ** 2) - .028;
    grid(32, 12, (u, v) => {
      const x0 = (u * 2 - 1) * frontX(.9), y = lerp(.22, topY(x0), v), x = (u * 2 - 1) * frontX(y);
      return onNose(x, y, 0);
    });
    for (const s of [-1, 1]) grid(8, 8, (u, v) => {
      const y = lerp(.22, .62, v), z = lerp(archEdge(y, axleZ.front, 1), zFront(frontX(y), y), u);
      return [s * halfWidth(y, z), y, z];
    });
    const across = (y, half, out) => Array.from({ length: 9 }, (_, i) => { const x = (i / 8 * 2 - 1) * half; return onNose(x, y, out); });
    for (const [y, half] of [[.795, .36], [.76, .375], [.725, .37]]) tube(across(y, half, .004), .011, dark);
    tube(across(.632, frontX(.632) - .02, .003), .006, trim);
    const logo = onNose(0, .76, .022);
    ring(logo, .062, .009, chrome, 'z');
    box([logo[0], logo[1], logo[2] - .006], [.1, .1, .004], 0x2d3640);
    for (const [p0, p1] of VW_LOGO) tube([[p0[0], logo[1] + p0[1], logo[2]], [p1[0], logo[1] + p1[1], logo[2]]], .0055, chrome);
    grid(24, 3, (u, v) => {
      const y = lerp(.3, .43, v), x = (u * 2 - 1) * lerp(.4, .44, v);
      return onNose(x, y, .004);
    }, dark);
    for (const y of [.335, .365, .395]) tube(across(y, .41, .01), .008, paint);
    for (const s of [-1, 1]) {
      grid(12, 3, (u, v) => {
        const y = lerp(.3, .42, v), x = s * lerp(.52, .7 - .04 * v, u);
        return onNose(x, y, .004);
      }, dark);
      for (const y of [.33, .36, .39]) tube([onNose(s * .53, y, .01), onNose(s * .68, y, .01)], .007, paint);
    }
    box([0, .52, zFront(0, .52) + .01], [.43, .135, .012], 0xc8cdd0);
    box([0, .52, zFront(0, .52) + .003], [.39, .05, .006], 0x3a3f45);
    grid(32, 1, (u, v) => {
      const y = lerp(.22, .26, v), x = (u * 2 - 1) * (frontX(y) - .01);
      return onNose(x, y, .004);
    }, trim);
  });
  part('exterior.bumper.rear', ({ grid, box }) => {
    const xc = y => corner(y, zb);
    const zb = (x, y) => -1.99 + .17 * (Math.abs(x) / .84) ** 2.6 + .3 * Math.max(0, .36 - y);
    grid(32, 10, (u, v) => {
      const y = lerp(.22, .64, v), x = (u * 2 - 1) * xc(y);
      return [x, y, zb(x, y)];
    });
    for (const s of [-1, 1]) grid(6, 6, (u, v) => {
      const y = lerp(.22, .64, v), z = lerp(archEdge(y, axleZ.rear, -1), zb(xc(y), y), u);
      return [s * halfWidth(y, z), y, z];
    });
    box([0, .49, zb(0, .49) - .012], [.43, .135, .012], 0xc8cdd0);
    box([0, .49, zb(0, .49) - .019], [.39, .05, .004], 0x3a3f45);
    grid(24, 1, (u, v) => {
      const y = lerp(.225, .3, v), x = (u * 2 - 1) * (xc(y) - .03);
      return [x, y, zb(x, y) - .005];
    }, trim);
  });

  for (const [side, sign] of Object.entries(sideX)) {
    const frontHinge = { point: [sign * .865, .9, .88], axis: 'y', angle: -sign * 1.14 };
    const rearHinge = { point: [sign * .865, .9, -.205], axis: 'y', angle: -sign * 1.14 };
    const sidePoint = (z, y, out = 0) => [sign * (halfWidth(y, z) + out), y, z];
    const glassPoint = (z, y, out = 0) => [sign * (glassX(y) + out), y, z];

    part('exterior.mirror.' + side, ({ ball, box }) => {
      box([sign * .9, 1.135, .74], [.09, .05, .08]);
      ball([sign * .99, 1.165, .72], [.11, .075, .088], trim);
      ball([sign * 1.0, 1.165, .655], [.088, .058, .016], 0x9fb4c0);
    }, frontHinge);

    part('exterior.headlight.' + side, ({ grid, ball, ring }) => {
      const at = (angle, r, out) => {
        let [x, y] = superellipse(.6, .765, .2, .058, 2.6, .1, angle, r);
        y = .765 + (y - .765) * lerp(.85, 1.25, clamp01((x - .4) / .4));
        const c = frontX(y) - .006;
        if (x <= c) return [sign * x, y, zFront(x, y) + out];
        return [sign * (c + out), y, zFront(c, y) - (x - c) * 1.8];
      };
      grid(40, 5, (u, v) => at(u * Math.PI * 2, v, .012), lens);
      grid(40, 1, (u, v) => at(u * Math.PI * 2, lerp(1, 1.07, v), .011), trim);
      for (const [x, y, r] of [[.53, .76, .045], [.68, .775, .04]]) {
        const p = [sign * x, y, zFront(x, y) + .016];
        ball(p, [r, r, .016], 0xe8f1f5);
        ring(p, r + .005, .005, chrome, 'z');
      }
    });
    const lampAt = (y, t, out = .008) => {
      const p = cornerPoint(sign, y, t), q = cornerPoint(sign, y, t - .01);
      const nx = p[2] - q[2], nz = -(p[0] - q[0]), n = Math.hypot(nx, nz) || 1;
      return [p[0] + sign * Math.abs(nx / n) * out, y, p[2] - Math.abs(nz / n) * out];
    };
    part('exterior.tail_light.' + side, ({ grid, ball }) => {
      grid(10, 10, (u, v) => {
        const y = lerp(.83, 1.15, v), round = .12 * (1 - Math.sin(Math.PI * v)) ** 2;
        return lampAt(y, lerp(.3 + round, 1 - round * .4, u));
      }, red);
      const p = lampAt(.9, .82, .014);
      ball(p, [.045, .045, .045], 0xe7e9ea);
    });

    for (const [axle, z] of Object.entries(axleZ)) {
      const front = axle === 'front';
      const key = axle + '_' + side;
      const hinge = front ? frontHinge : rearHinge;
      const start = front ? .88 : -.205, end = front ? frontDoorEnd : -1.12;
      if (front || !twoDoors) part('exterior.door.' + key, ({ grid, box }) => {
        grid(22, 14, (u, v) => {
          const zz = lerp(start, end, u), y = lerp(sideBottom(zz), belt(zz), v);
          return sidePoint(zz, y);
        });
        grid(14, 1, (u, v) => {
          const zz = lerp(start - .03, end + .03, u), y = lerp(.56, .62, v);
          return sidePoint(zz, y, .01);
        }, trim);
        grid(1, 6, (u, v) => {
          const y = lerp(sideBottom(end), belt(end), v);
          return sidePoint(end + .004 - .008 * u, y, .002);
        }, dark);
        const hz = end + (front ? .13 : .1);
        box([sign * (halfWidth(1.0, hz) + .012), 1.0, hz], [.025, .035, .15], dark);
      }, hinge);
      part('exterior.window.' + key, ({ grid, tube }) => {
        const glassFront = front ? y => aEdge(y) - .05 : () => -.25;
        const glassRear = front ? frontDoorEnd + .04 : y => cEdge(y);
        const rearAt = typeof glassRear === 'function' ? glassRear : () => glassRear;
        if (front || !twoDoors) {
          grid(8, 5, (u, v) => {
            const y = lerp(belt(0), ROOF - .01, v);
            return glassPoint(lerp(rearAt(y), glassFront(y), u), y, .004);
          }, glass);
          if (front) grid(4, 4, (u, v) => {
            const y = lerp(belt(.8), 1.27, v), zf = glassFront(y);
            return glassPoint(lerp(Math.max(zf - .2 * (1 - v), zf - .02), zf, u), y, .009);
          }, dark);
          else tube([glassPoint(-.86, belt(-.86), .012), glassPoint(-.82, ROOF - .005, .012)], .012);
          const pillarZ = front ? frontDoorEnd : -.205;
          grid(1, 5, (u, v) => {
            const y = lerp(belt(pillarZ), ROOF, v);
            return glassPoint(front ? lerp(pillarZ, pillarZ + .045, u) : lerp(pillarZ - .045, pillarZ, u), y, .008);
          }, dark);
          const frame = [];
          for (let i = 0; i <= 6; i++) { const y = lerp(belt(0), ROOF - .005, i / 6); frame.push(glassPoint(glassFront(y), y, .01)); }
          for (let i = 1; i <= 4; i++) { const zz = lerp(glassFront(ROOF - .005), rearAt(ROOF), i / 4); frame.push(glassPoint(zz, ROOF - .005, .01)); }
          tube(frame, .014);
          tube([glassPoint(glassFront(belt(0)), belt(0), .012), glassPoint(rearAt(belt(0)), belt(0), .012)], .012);
        } else {
          grid(8, 5, (u, v) => {
            const y = lerp(belt(-.8), ROOF - .01, v);
            return glassPoint(lerp(cEdge(y), -.55, u), y, .004);
          }, glass);
          tube([glassPoint(-.55, belt(-.55), .01), glassPoint(-.55, ROOF - .005, .01), glassPoint(cEdge(ROOF), ROOF - .005, .01), glassPoint(cEdge(belt(-1)), belt(-1), .01), glassPoint(-.55, belt(-.55), .01)], .013);
        }
      }, front || !twoDoors ? hinge : null);
      part('exterior.fender.' + key, ({ grid }) => {
        grid(16, 2, (u, v) => {
          const a = Math.PI * u, y = .3 + (ARCH - .006) * Math.sin(a);
          return [sign * (halfWidth(y, z) - .008 - .3 * v), y, z + (ARCH - .006) * Math.cos(a)];
        }, dark);
        if (front) {
          grid(14, 10, (u, v) => {
            const zt = lerp(.885, 2.0, u), top = zt > .92 ? hoodEdge(zt) : belt(zt);
            const y = lerp(sideBottom(zt), top, v);
            return sidePoint(Math.min(zt, zFront(frontX(y), y) - .004), y);
          });
          return;
        }
        const zStart = twoDoors ? frontDoorEnd - .005 : -1.125;
        grid(24, 14, (u, v) => {
          const zz = lerp(zStart, -1.8, u), y = lerp(sideBottom(zz), belt(zz), v);
          return sidePoint(zz, y);
        });
        grid(14, 18, (u, v) => cornerPoint(sign, lerp(.62, ROOF, v), u));
        grid(4, 6, (u, v) => {
          const y = lerp(belt(-1.4), ROOF, v), zs = cEdge(y) - .015, ze = Math.max(-1.8, zBack(glassX(y), y) + .17);
          return glassPoint(lerp(zs, ze, u), y);
        });
        if (sign > 0) grid(20, 2, (u, v) => {
          const a = u * Math.PI * 2, zz = -1.43 + .075 * Math.cos(a) * v, y = 1.0 + .075 * Math.sin(a) * v;
          return sidePoint(zz, y, .005);
        });
        if (twoDoors) grid(1, 5, (u, v) => {
          const y = lerp(belt(-.5), ROOF, v);
          return glassPoint(lerp(-.555, frontDoorEnd + .035, u), y, .002);
        });
      });
      part('exterior.turn_signal.' + key, ({ box, grid }) => {
        if (front) {
          grid(16, 2, (u, v) => {
            const [x, y] = superellipse(.74, .67, .045, .022, 2.2, .15, u * Math.PI * 2, v), c = frontX(y) - .004;
            return [sign * Math.min(x, c), y, zFront(Math.min(x, c), y) + .014];
          }, amber);
          box([sign * (halfWidth(.85, 1.66) + .006), .85, 1.66], [.008, .025, .06], amber);
        } else {
          const p = lampAt(1.06, .72, .012);
          box(p, [.09, .045, .012], amber);
        }
      });
      part('exterior.tire.' + key, ({ ring, cylinder }) => {
        ring([sign * TRACK, WY, z], .255, .068, 0x151923);
        cylinder([sign * TRACK, WY, z], .64, .17, 0x191d25, 'x');
        ring([sign * (TRACK + .07), WY, z], .262, .022, 0x23282e);
      });
      part('exterior.wheel.' + key, ({ ring, cylinder, ball }) => {
        const x = sign * (TRACK + .07);
        cylinder([x, WY, z], .38, .02, steel, 'x');
        ring([x + sign * .008, WY, z], .186, .012, steel);
        ring([x + sign * .009, WY, z], .1, .016, 0x30363d);
        for (let j = 0; j < 8; j++) {
          const a = (j + .5) * Math.PI / 4;
          cylinder([x + sign * .008, WY + .142 * Math.cos(a), z + .142 * Math.sin(a)], .045, .006, 0x0b0d10, 'x');
        }
        cylinder([x + sign * .012, WY, z], .075, .012, 0x30363d, 'x');
        for (let j = 0; j < 4; j++) {
          const a = j * Math.PI / 2 + Math.PI / 4;
          ball([x + sign * .02, WY + .045 * Math.cos(a), z + .045 * Math.sin(a)], [.008, .011, .011], metal);
        }
      });
      const sx = sign * .6;
      part('suspension.shock.' + key, ({ cylinder }) => {
        cylinder([sx, .51, z], .075, .28, dark); cylinder([sx, .69, z], .041, .2);
      });
      part('suspension.spring.' + key, ({ tube }) => {
        const points = Array.from({ length: 41 }, (_, i) => [sx + .078 * Math.cos(i * Math.PI / 5), .45 + i * .0078, z + .078 * Math.sin(i * Math.PI / 5)]);
        tube(points, .013, 0x558da3);
      });
      part('suspension.bearing.' + key, ({ ring }) => ring([sign * .69, WY, z], .068, .022, metal));
      if (front) {
        part('brakes.' + key + '.disc', ({ cylinder, ring }) => {
          cylinder([sign * .71, WY, z], .3, .032, metal, 'x'); ring([sign * .73, WY, z], .115, .009, 0xb9c4c9);
        });
        part('brakes.' + key + '.pads', ({ box }) => box([sign * .715, WY + .044, z - .13], [.08, .11, .072], 0xa45542));
      } else part('brakes.' + key + '.assembly', ({ cylinder }) => cylinder([sign * .71, WY, z], .27, .087, metal, 'x'));
    }

    part('interior.speaker.' + side, ({ cylinder }) => cylinder([sign*.81,.79,.4], .15,.04, dark, 'x'));
    part('electrical.alarm.ultrasonic_' + side, ({ ball }) => ball([sign*.6,1.62,-.05], [.052,.036,.041]));
  }

  const boxes = {
    'interior.dashboard': [[0,1.13,.59],[1.51,.21,.32],dark],
    'interior.instrument_cluster': [[-.42,1.273,.46],[.26,.105,.048],0x6b96a6],
    'interior.radio': [[0,1.13,.403],[.23,.096,.044],0x587485],
    'interior.climate_controls': [[0,1.014,.412],[.23,.081,.045],0x59636c],
    'interior.vents': [[0,1.24,.428],[.25,.051,.043],0x85919b],
    'interior.lighting': [[0,1.72,-.25],[.19,.033,.088],0xe9dcbb],
    'interior.obd2': [[-.53,.903,.421],[.109,.046,.059],0x8569a5],
    'interior.power_socket_12v': [[.12,.832,.167],[.058,.054,.06],metal],
    'interior.handbrake': [[.09,.712,-.39],[.046,.049,.25],dark],
    'engine.block': [[-.2,.71,1.21],[.62,.31,.53],metal],
    'engine.head': [[-.2,.908,1.21],[.67,.123,.43],0x40474f],
    'engine.timing_belt': [[-.58,.798,1.26],[.11,.34,.26],dark],
    'engine.accessory_belt': [[-.62,.681,1.48],[.043,.24,.108],0x2d333a],
    'engine.battery': [[.55,.92,1.18],[.29,.237,.28],0x414a52],
    'engine.air_filter': [[.04,1.036,1.03],[.46,.104,.25],0x31393f],
    'engine.injection': [[-.184,.941,1.483],[.486,.071,.077],0x7592a6],
    'engine.oil': [[-.2,.555,1.22],[.44,.112,.34],0x526475],
    'engine.transmission': [[.267,.634,1.21],[.329,.281,.393],metal],
    'engine.washer_reservoir': [[.648,.846,1.55],[.13,.24,.164],0xcddbe3],
    'brakes.fluid_reservoir': [[-.6,.982,.907],[.118,.103,.149],0xdaceb1],
    'cooling.radiator': [[0,.797,1.758],[1.22,.365,.074],0x667987],
    'underbody.fuel_tank': [[0,.449,-.938],[.91,.202,.49],0x56626a],
    'underbody.floor': [[0,.559,-.356],[1.69,.084,2.392],0x3c4148],
    'suspension.rear': [[0,.355,-1.27],[1.42,.07,.143],0x646e78]
  };
  for (const [id, [p, size, color]] of Object.entries(boxes)) part(id, ({ box, cylinder }) => {
    box(p,size,color);
    if (id === 'engine.battery') for (const x of [.455,.645]) cylinder([x,1.052,1.1], .043,.029,x < .5 ? 0xdb555f : metal);
    if (id === 'cooling.radiator') for (let i = 0; i < 13; i++) box([-.54+i*.09,.796,1.802],[.021,.316,.024],dark);
  });
  for (const [id, x, width, z] of [['driver',-.416,.51,-.035], ['passenger',.416,.51,-.035], ['rear',0,1.39,-1.13]]) {
    part('interior.seat.' + id, ({ box }) => {
      box([x,.738,z],[width,.16,.47],0x555761);
      box([x,.998,z-.237],[width,.49,.143],0x454851,[-.16,0,0]);
      box([x,1.292,z-.253],[width*.42,.139,.12],dark);
    });
  }
  part('interior.steering_wheel', ({ ring, box }) => {
    ring([-.42,1.157,.328], .148,.021,dark,'z');
    box([-.42,1.15,.328],[.245,.044,.028],dark);
  });
  part('interior.seat_belts', ({ tube }) => {
    for (const x of [-.743,.743]) tube([[x,1.453,-.26],[x,.957,-.19],[x*.8,.75,-.16]],.016,0x303035);
  });
  part('interior.pedals', ({ box }) => {
    for (const x of [-.52,-.42,-.32]) box([x,.725,.635],[.07,.1,.024],metal,[-.27,0,0]);
  });
  part('interior.gear_lever', ({ cylinder, ball }) => {
    cylinder([0,.745,.232],.03,.174); ball([0,.846,.232],[.043,.038,.042],dark);
  });
  part('cooling.expansion_tank', ({ ball, cylinder }) => {
    ball([.55,.986,.877],[.126,.123,.123],0xe2c7aa); cylinder([.55,1.105,.877],.091,.036,0x456d9e);
  });
  part('cooling.fan', ({ ring, cylinder, box }) => {
    ring([0,.79,1.693],.147,.014,dark,'z'); cylinder([0,.79,1.667],.084,.043,dark,'z');
    for (let i=0;i<5;i++) {
      const a=i*2*Math.PI/5;
      box([.092*Math.cos(a),.79+.092*Math.sin(a),1.66],[.104,.042,.026],dark,[0,0,a]);
    }
  });
  const rounds = {
    'engine.alternator': [[-.5,.695,1.485],.136,.12,'x'],
    'engine.starter': [[.237,.61,1.484],.12,.172,'x'],
    'engine.ac_compressor': [[-.411,.57,1.51],.143,.109,'x'],
    'cooling.water_pump': [[-.461,.781,1.452],.12,.092,'x'],
    'cooling.thermostat': [[.204,.887,1.487],.09,.093,'z'],
    'underbody.catalytic_converter': [[-.122,.378,.807],.172,.27,'z'],
    'suspension.steering': [[0,.433,1.004],.081,1.19,'x']
  };
  for (const [id,[p,d,l,axis]] of Object.entries(rounds)) part(id, ({ cylinder }) => cylinder(p,d,l,metal,axis));
  part('engine.intake', ({ tube }) => tube([[.29,1.001,1.03],[.4,.983,1.078],[.368,.963,1.292],[.2,.919,1.315]],.057));
  part('engine.ignition', ({ tube }) => {
    for (let i=0;i<4;i++) tube([[-.439+i*.146,.993,1.315],[-.439+i*.146,1.008,1.407],[-.326,.989,1.464]],.013,0x5786ac);
  });
  part('cooling.hoses', ({ tube }) => {
    tube([[.551,.917,.868],[.685,.797,1.15],[.59,.789,1.57],[.475,.797,1.721]],.028);
    tube([[-.33,.721,1.721],[-.368,.708,1.58],[-.288,.763,1.477]],.03);
  });
  part('underbody.exhaust', ({ tube, cylinder }) => {
    tube([[-.12,.375,1.1],[-.12,.362,.55],[.064,.348,-.37],[.23,.367,-1.3],[.33,.354,-1.967]],.035,metal);
    cylinder([.287,.367,-1.54],.165,.37,metal,'z');
  });
  part('underbody.chassis', ({ box }) => { for (const x of [-.61,.61]) box([x,.504,0],[.118,.143,3.49],metal); });
  part('suspension.front', ({ tube }) => {
    for (const x of [-1,1]) tube([[x*.29,.423,1.047],[x*.67,.345,1.18],[x*.43,.387,1.396]],.037,metal);
  });
  part('suspension.driveshafts', ({ cylinder }) => cylinder([0,.395,1.18],.054,1.4,metal,'x'));
  part('suspension.cv_joints', ({ ball }) => { for (const x of [-.60,.60]) ball([x,.395,1.18],[.083,.058,.06],dark); });
  part('suspension.bushings', ({ ring }) => {
    for (const x of [-.46,.46]) for (const z of [-1.34,1.16]) ring([x,.408,z],.046,.016,dark,'x');
  });

  for (const c of components) if (!parts.has(c.id) && !(sideDoors === 2 && isRearDoor(c.id))) throw new Error('Componente sem geometria: ' + c.id);
  const bounds = new T.Box3();
  root.updateMatrixWorld(true);
  for (const p of parts.values()) {
    p.center = bounds.setFromObject(p.group).getCenter(new T.Vector3());
    p.scatter = p.center.clone().sub(new T.Vector3(0,.64,0)).multiply(new T.Vector3(.77,.86,.26));
  }
  return { root, parts, hinges };
}

"""Generate the editable Suspension Lab rig and its batched WebGL asset."""

from math import cos, sin, tau
from pathlib import Path

import bpy
from mathutils import Vector


ROOT = Path(__file__).resolve().parents[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.unit_settings.system = 'METRIC'


def xyz(point):
    x, y, z = point
    return x, -z, y  # Three.js Y-up to Blender Z-up


def finish(obj, name, material, group, smooth=False):
    obj.name = name
    obj.parent = group
    obj.data.materials.append(material)
    for polygon in obj.data.polygons:
        polygon.use_smooth = smooth
    return obj


def material(name, color, metal, roughness):
    mat = bpy.data.materials.new(name)
    mat.diffuse_color = (*color, 1)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get('Principled BSDF')
    shader.inputs['Base Color'].default_value = mat.diffuse_color
    shader.inputs['Metallic'].default_value = metal
    shader.inputs['Roughness'].default_value = roughness
    return mat


def anchor(name, point=(0, 0, 0)):
    obj = bpy.data.objects.new(name, None)
    bpy.context.collection.objects.link(obj)
    obj.location = xyz(point)
    return obj


def bevel(obj, width):
    mod = obj.modifiers.new('Production edge radius', 'BEVEL')
    mod.width, mod.segments = width, 2
    mod.harden_normals = True
    normal = obj.modifiers.new('Weighted face normals', 'WEIGHTED_NORMAL')
    normal.keep_sharp = True


def box(group, name, point, size, mat, edge=.006, angle=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz(point))
    obj = bpy.context.object
    obj.dimensions = tuple(abs(v) for v in xyz(size))
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    obj.rotation_euler.y = -angle
    bevel(finish(obj, name, mat, group), edge)
    return obj


def shaft(group, name, a, b, radius, mat, sides=32, edge=.002):
    midpoint = (Vector(xyz(a)) + Vector(xyz(b))) * .5
    axis = Vector(xyz(b)) - Vector(xyz(a))
    bpy.ops.mesh.primitive_cylinder_add(vertices=sides, radius=radius, depth=axis.length, location=midpoint)
    obj = finish(bpy.context.object, name, mat, group)
    obj.rotation_mode = 'QUATERNION'
    obj.rotation_quaternion = axis.to_track_quat('Z', 'Y')
    for poly in obj.data.polygons:
        poly.use_smooth = len(poly.vertices) == 4
    bevel(obj, edge)
    return obj


def revolve(group, name, profile, mat, segments=72, axis='z', sectors=1, gap=0):
    """Closed swept profile. A separated sector makes physical vents or slots."""
    vertices, faces = [], []
    count = len(profile)
    for sector in range(sectors):
        offset = len(vertices)
        ring_count = segments + int(bool(gap))
        for step in range(ring_count):
            angle = sector * tau / sectors + gap / 2 + step / segments * (tau / sectors - gap)
            for radius, axial in profile:
                x, y = radius * cos(angle), radius * sin(angle)
                vertices.append(xyz((x, y, axial) if axis == 'z' else (x, axial, -y)))
        for step in range(segments):
            a = offset + step * count
            b = offset + (step + 1) % ring_count * count
            for j in range(count):
                nxt = (j + 1) % count
                faces.append((a + j, b + j, b + nxt, a + nxt))
        if gap:
            faces.append(tuple(range(offset, offset + count)))
            last = offset + segments * count
            faces.append(tuple(reversed(range(last, last + count))))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode='OBJECT')
    return finish(obj, name, mat, group, smooth=True)


graphite = material('Powder coat / graphite blue', (.031, .062, .090), .42, .34)
aluminum = material('Machined satin aluminum', (.36, .47, .54), .88, .26)
steel = material('Hardened tool steel', (.11, .15, .20), .77, .32)
chrome = material('Polished machined edges', (.64, .71, .76), .93, .20)
rubber = material('Molded carbon rubber', (.019, .023, .026), .02, .82)
amber = material('Safety amber enamel', (.80, .34, .050), .24, .38)
red = material('Vermilion anodized housing', (.42, .041, .025), .64, .29)
bronze = material('Bronze damper identification', (.40, .21, .062), .78, .33)

bench = anchor('BeltFrame')
box(bench, 'Recessed welded bed', (0, -.331, 0), (7.43, .08, 1.32), graphite, .024)
for z in (-.684, .684):
    box(bench, 'Boxed side beam', (0, -.17, z), (7.46, .25, .11), graphite, .018)
    box(bench, 'Brushed edge guard', (0, -.025, z), (7.38, .048, .102), aluminum)
    box(bench, 'Recessed guard channel', (0, .001, z), (7.30, .006, .051), steel, .002)
    for i in range(32):
        box(bench, 'Safety stripe', (-3.57 + i * .23, .006, z), (.083, .004, .041), amber, .001, -.32)
    for i in range(14):
        x = -3.19 + i * .49
        shaft(bench, 'Hex socket rail fastener', (x, -.080, z), (x, -.080, z * 1.089), .009, chrome, 6)
    for x in (-2.85, 2.85):
        box(bench, 'Load foot bracket', (x, -.266, z), (.17, .18, .15), steel)
        shaft(bench, 'Vibration isolator', (x, -.394, z), (x, -.354, z), .083, rubber)
for x in (-.55, -.28, 0, .28, .55):
    box(bench, 'Cross-member under test span', (x, -.290, 0), (.077, .105, 1.32), steel)
for x in (-3.60, 3.60):
    for z in (-.691, .691):
        box(bench, 'Cast bearing block', (x, -.118, z), (.277, .218, .115), graphite, .026)
        shaft(bench, 'Bearing race', (x, -.120, z), (x, -.120, z * 1.12), .086, aluminum)
        shaft(bench, 'Axle end', (x, -.120, z), (x, -.120, z * 1.15), .041, chrome)
    roller = anchor('RollerLeft' if x < 0 else 'RollerRight', (x, -.120, 0))
    shaft(roller, 'Knurled belt drum', (0, 0, -.62), (0, 0, .62), .116, steel, 64)
    for z in (-.605, -.41, 0, .41, .605):
        shaft(roller, 'Roller traction band', (0, 0, z - .010), (0, 0, z + .010), .117, rubber)
    for i in range(8):
        angle = i * tau / 8
        box(roller, 'Drum tracking mark', (.113 * cos(angle), .113 * sin(angle), .609), (.010, .015, .022), amber, .001, angle)
box(bench, 'Motor gearbox casting', (3.04, -.19, -.86), (.45, .24, .31), graphite, .034)
shaft(bench, 'Three phase motor case', (3.04, -.19, -.88), (3.04, -.19, -1.19), .105, steel)
for i in range(8):
    z = -.88 - i * .039
    shaft(bench, 'Cooling fin', (3.04, -.19, z), (3.04, -.19, z - .012), .115, aluminum)

holder = anchor('HolderFrame')
box(holder, 'Milled holder base', (0, -.095, -.96), (.89, .085, .48), steel, .016)
for x in (-.30, .30):
    box(holder, 'Extruded channel column', (x, .56, -1.10), (.095, 1.22, .09), graphite)
    for side in (-1, 1):
        box(holder, 'Column T-slot lip', (x + side * .034, .56, -1.050), (.021, 1.20, .014), aluminum, .002)
    for y in (.08, .19, .94, 1.08):
        shaft(holder, 'Column shoulder fastener', (x, y, -1.046), (x, y, -1.030), .014, chrome, 6)
for y in (.115, .61, 1.12):
    box(holder, 'Gusseted crosshead', (0, y, -1.10), (.70, .079, .088), aluminum)
box(holder, 'Reinforcing backplate', (0, .55, -1.16), (.53, .34, .046), graphite, .014)
box(holder, 'Datum plate', (0, .55, -1.132), (.155, .064, .009), amber, .003)

wheel = anchor('WheelRim')
revolve(wheel, 'Forged rim barrel', [(.199, -.097), (.211, -.106), (.215, -.091), (.210, -.055),
                                   (.210, .074), (.217, .093), (.214, .108), (.201, .103), (.202, .073), (.202, -.075)], aluminum)
for i in range(5):
    angle = i * tau / 5
    for side in (-1, 1):
        a, b = angle + side * .08, angle + side * .16
        start = (.047 * cos(a), .047 * sin(a), .132)
        end = (.204 * cos(b), .204 * sin(b), .088)
        spokes = shaft(wheel, 'Concave forged split spoke', start, end, .019, aluminum, 5, .005)
        spokes.scale.y = .62
    x, y = .042 * cos(angle), .042 * sin(angle)
    shaft(wheel, 'Recessed hub lug', (x, y, .130), (x, y, .152), .010, chrome, 6)
shaft(wheel, 'Wheel hub', (0, 0, .097), (0, 0, .143), .063, steel)
shaft(wheel, 'Machined hub center cap', (0, 0, .139), (0, 0, .157), .027, aluminum)

rotor = anchor('BrakeRotor')
revolve(rotor, 'Two-piece floating rotor hat', [(.032, -.091), (.098, -.091), (.109, -.078),
                                             (.105, -.066), (.052, -.067), (.032, -.072)], steel)
for z in (-.071, -.053):
    revolve(rotor, 'Slotted friction disc', [(.089, z - .003), (.151, z - .003), (.153, z),
                                            (.150, z + .003), (.089, z + .003)], chrome, 8, sectors=12, gap=.027)
for index in range(24):
    a = index * tau / 24
    box(rotor, 'Open ventilation vane', (.122 * cos(a), .122 * sin(a), -.062), (.054, .008, .013), steel, .001, a + .14)

caliper = anchor('BrakeCaliper')
box(caliper, 'Cast twin-piston bridge', (-.151, .050, -.073), (.065, .152, .088), red, .022, .24)
for y in (.007, .095):
    shaft(caliper, 'Piston casting boss', (-.159, y, -.090), (-.159, y, -.020), .029, red)
    shaft(caliper, 'Caliper retaining stud', (-.159, y, -.020), (-.159, y, -.014), .009, chrome, 6)
box(caliper, 'Floating pad bridge', (-.167, .049, -.022), (.012, .096, .009), steel, .003, .23)

tire = anchor('TireCarcass')
profile = [(.605, -.101), (.619, -.109), (.642, -.119), (.659, -.120), (.680, -.123),
           (.730, -.128), (.790, -.130), (.850, -.127), (.898, -.121), (.935, -.111),
           (.960, -.098), (.974, -.081), (.981, -.057), (.983, -.028)]
profile += [(radius, -z) for radius, z in reversed(profile)] + [(.594, .085), (.594, -.085)]
revolve(tire, 'Radial carcass with bead seat and shoulder', [(radius * .34, z) for radius, z in profile], rubber, 96)

for name, radius in [('DamperShell', .031), ('StrutShell', .043)]:
    shell = anchor(name)
    bore = radius - .005
    revolve(shell, 'Honed hollow shock body', [(bore, -.5), (radius - .002, -.5), (radius, -.47),
                                               (radius, .47), (radius - .002, .5), (bore, .5)], red, axis='y')
    revolve(shell, 'Machined identifier band', [(radius, .30), (radius + .0011, .30),
                                                 (radius + .0011, .34), (radius, .34)], bronze, axis='y')

arm = anchor('ForgedArm')
box(arm, 'Tapered arm load web', (0, 0, 0), (.042, 1, .031), red, .009)
box(arm, 'Raised stiffening rib', (0, -.025, .015), (.014, .82, .011), red, .004)

source = ROOT / 'models' / 'suspension-rig.blend'
runtime = ROOT / 'src' / 'assets' / 'suspension-rig.glb'
source.parent.mkdir(exist_ok=True)
runtime.parent.mkdir(exist_ok=True)
bpy.context.preferences.filepaths.save_version = 0

# Lay out the editable file as a test bench plus separate replacement parts.
# Restore local bind coordinates before exporting the runtime asset.
preview = {
    'WheelRim': ((0, .34, 0), 1), 'BrakeRotor': ((0, .34, 0), 1),
    'BrakeCaliper': ((0, .34, 0), 1), 'TireCarcass': ((0, .34, 0), 1),
    'DamperShell': ((.15, .48, -.57), .29), 'StrutShell': ((1.28, .33, -.35), .31),
    'ForgedArm': ((1.50, .28, -.35), .25),
}
for name, (point, height) in preview.items():
    obj = bpy.data.objects[name]
    obj.location = xyz(point)
    obj.scale.z = height
bpy.ops.object.select_all(action='DESELECT')
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type != 'VIEW_3D':
            continue
        view = area.spaces.active
        view.region_3d.view_location = xyz((0, .31, -.27))
        view.region_3d.view_distance = 5.3
        view.region_3d.view_rotation = Vector(xyz((-1.2, .80, 1.7))).to_track_quat('Z', 'Y')
        view.shading.color_type = 'MATERIAL'
bpy.ops.wm.save_as_mainfile(filepath=str(source), compress=True)
for name in preview:
    obj = bpy.data.objects[name]
    obj.location = (0, 0, 0)
    obj.scale = (1, 1, 1)

# Bake modifiers and batch by material under each independent moving anchor.
for group in [obj for obj in bpy.context.scene.objects if obj.type == 'EMPTY']:
    batches = {}
    for mesh in list(group.children):
        batches.setdefault(mesh.data.materials[0].name, []).append(mesh)
    for name, meshes in batches.items():
        bpy.ops.object.select_all(action='DESELECT')
        for mesh in meshes:
            mesh.select_set(True)
        bpy.context.view_layer.objects.active = meshes[0]
        bpy.ops.object.convert(target='MESH')
        if len(meshes) > 1:
            bpy.ops.object.join()
        bpy.context.object.name = f'{group.name} / {name}'

bpy.ops.export_scene.gltf(filepath=str(runtime), export_format='GLB', export_yup=True,
                          export_texcoords=False, export_materials='EXPORT', export_extras=True)

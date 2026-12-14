import math
import os
import sys
import bpy
import bmesh
from mathutils import Vector, Matrix


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_or_create_material(name, base_color, roughness=0.40, metallic=0.0, alpha=1.0):
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    if "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = alpha
    if alpha < 0.999 and hasattr(mat, "blend_method"):
        mat.blend_method = "BLEND"

    return mat


def create_materials():
    return {
        "body_top": get_or_create_material("Mat_BodyTop", (0.14, 0.37, 0.12), roughness=0.40),
        "body_bottom": get_or_create_material("Mat_BodyBottom", (0.38, 0.68, 0.90), roughness=0.44),
        "accent": get_or_create_material("Mat_Accent", (0.86, 0.10, 0.09), roughness=0.32),
        "cowl_dark": get_or_create_material("Mat_CowlDark", (0.10, 0.11, 0.14), roughness=0.38, metallic=0.35),
        "metal": get_or_create_material("Mat_Metal", (0.68, 0.73, 0.78), roughness=0.25, metallic=0.78),
        "rubber": get_or_create_material("Mat_Rubber", (0.07, 0.08, 0.09), roughness=0.82),
        "glass": get_or_create_material("Mat_Glass", (0.45, 0.88, 1.00), roughness=0.08, alpha=0.48),
        "star_red": get_or_create_material("Mat_StarRed", (0.90, 0.08, 0.08), roughness=0.35),
        "star_border": get_or_create_material("Mat_StarBorder", (0.97, 0.94, 0.85), roughness=0.42),
        "leather": get_or_create_material("Mat_Leather", (0.28, 0.13, 0.05), roughness=0.55),
        "skin": get_or_create_material("Mat_Skin", (0.95, 0.68, 0.50), roughness=0.50),
        "yellow_tip": get_or_create_material("Mat_YellowTip", (0.98, 0.78, 0.05), roughness=0.32),
        "goggle_lens": get_or_create_material("Mat_GoggleLens", (0.45, 0.92, 1.0), roughness=0.10, metallic=0.15),
        "prop_blur": get_or_create_material("Mat_PropBlur", (0.82, 0.85, 0.90), roughness=0.35, alpha=0.18),
    }


def set_smooth(obj):
    if obj.type != "MESH":
        return
    for poly in obj.data.polygons:
        poly.use_smooth = True


def link_obj(obj, parent=None):
    bpy.context.collection.objects.link(obj)
    if parent is not None:
        obj.parent = parent
    return obj


def new_mesh_obj(name, bm, mat=None, parent=None, location=(0, 0, 0)):
    mesh = bpy.data.meshes.new(name + "_Mesh")
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.location = location
    if mat is not None:
        obj.data.materials.append(mat)
    set_smooth(obj)
    return link_obj(obj, parent)


def split_top_bottom_materials(obj, top_mat, bottom_mat, z_threshold=0.0):
    obj.data.materials.clear()
    obj.data.materials.append(top_mat)
    obj.data.materials.append(bottom_mat)
    for poly in obj.data.polygons:
        poly.material_index = 1 if poly.center.z < z_threshold else 0


def build_tapered_control_surface(name, length_x, chord_y, thick_z, is_vertical=False):
    """Streamlined airfoil-wedge control surface with rounded endcaps (no blocky boxes!)."""
    bm = bmesh.new()
    n_span = 8
    n_prof = 12
    rings = []
    for i in range(n_span + 1):
        u = i / n_span  # 0..1 along span
        s = (u - 0.5) * length_x
        taper = 0.72 + 0.28 * math.sin(u * math.pi)
        t_scale = 0.45 + 0.55 * math.sin(u * math.pi)
        ring = []
        for k in range(n_prof):
            ang = 2.0 * math.pi * k / n_prof
            # Cross-section: rounded leading hinge edge at 0, tapering aft to -chord_y
            # cos(ang) = +1 -> 0 (hinge), cos(ang) = -1 -> -chord_y
            y = -(0.5 * (1.0 - math.cos(ang))) * chord_y * taper + 0.04 * chord_y
            thickness = math.sin(ang) * thick_z * (0.65 + 0.35 * math.cos(ang)) * t_scale
            if is_vertical:
                ring.append(bm.verts.new((thickness, y, s)))
            else:
                ring.append(bm.verts.new((s, y, thickness)))
        rings.append(ring)

    for ri in range(len(rings) - 1):
        r0, r1 = rings[ri], rings[ri + 1]
        for k in range(n_prof):
            kn = (k + 1) % n_prof
            bm.faces.new((r0[k], r0[kn], r1[kn], r1[k]))
    bm.faces.new(reversed(rings[0]))
    bm.faces.new(rings[-1])
    return bm


def build_fuselage(mats, root):
    bm = bmesh.new()
    stations = [
        (2.48, 0.22, 0.22, 0.00),
        (2.38, 0.56, 0.56, 0.00),
        (2.10, 0.76, 0.76, 0.00),
        (1.65, 0.82, 0.80, 0.01),
        (1.10, 0.81, 0.79, 0.02),
        (0.45, 0.77, 0.77, 0.03),
        (-0.20, 0.70, 0.72, 0.04),
        (-0.90, 0.57, 0.62, 0.03),
        (-1.75, 0.41, 0.48, 0.02),
        (-2.55, 0.25, 0.33, 0.01),
        (-2.95, 0.10, 0.18, 0.02),
    ]

    n_seg = 32
    rings = []
    for y_pos, rx, rz, z_off in stations:
        ring = []
        for i in range(n_seg):
            ang = 2.0 * math.pi * i / n_seg
            x = math.cos(ang) * rx
            z = math.sin(ang) * rz + z_off
            if -0.45 < y_pos < 0.45 and math.sin(ang) > 0.52:
                cockpit_fac = math.cos((y_pos / 0.45) * math.pi * 0.5)
                z -= 0.25 * max(0.0, cockpit_fac)
            ring.append(bm.verts.new((x, y_pos, z)))
        rings.append(ring)

    for r_idx in range(len(rings) - 1):
        r0 = rings[r_idx]
        r1 = rings[r_idx + 1]
        for i in range(n_seg):
            j = (i + 1) % n_seg
            bm.faces.new((r0[i], r0[j], r1[j], r1[i]))

    bm.faces.new(reversed(rings[0]))
    bm.faces.new(rings[-1])

    fuse = new_mesh_obj("fuselage", bm, parent=root)
    split_top_bottom_materials(fuse, mats["body_top"], mats["body_bottom"], z_threshold=-0.10)

    # Cowl front dark plate
    bm_cowl = bmesh.new()
    bmesh.ops.create_uvsphere(bm_cowl, u_segments=28, v_segments=16, radius=0.52)
    bmesh.ops.scale(bm_cowl, vec=(1.0, 0.45, 1.0), verts=bm_cowl.verts)
    bmesh.ops.translate(bm_cowl, vec=(0.0, 2.34, 0.0), verts=bm_cowl.verts)
    new_mesh_obj("cowl_front", bm_cowl, mats["cowl_dark"], parent=fuse)

    # 9 radial cooling louvers on nose
    for i in range(9):
        ang = 2.0 * math.pi * i / 9.0
        bm_l = bmesh.new()
        bmesh.ops.create_cube(bm_l, size=1.0)
        bmesh.ops.scale(bm_l, vec=(0.11, 0.16, 0.22), verts=bm_l.verts)
        louver = new_mesh_obj(f"cowl_louver_{i}", bm_l, mats["metal"], parent=fuse)
        r = 0.40
        louver.location = (math.cos(ang) * r, 2.46, math.sin(ang) * r)
        louver.rotation_euler = (0.0, ang, 0.0)

    # Red cowl accent band
    bm_band = bmesh.new()
    bmesh.ops.create_cone(
        bm_band,
        cap_ends=False,
        cap_tris=False,
        segments=32,
        radius1=0.69,
        radius2=0.59,
        depth=0.22,
    )
    bmesh.ops.rotate(bm_band, cent=(0, 0, 0), matrix=Matrix.Rotation(-math.pi / 2, 3, "X"), verts=bm_band.verts)
    bmesh.ops.translate(bm_band, vec=(0, 2.26, 0), verts=bm_band.verts)
    new_mesh_obj("cowl_band", bm_band, mats["accent"], parent=fuse)

    # 6 stubby exhaust pipes
    for side in (-1, 1):
        for idx, z_ang in enumerate((-0.25, 0.08, 0.40)):
            bm_ex = bmesh.new()
            bmesh.ops.create_cone(bm_ex, cap_ends=True, segments=10, radius1=0.048, radius2=0.04, depth=0.22)
            ex = new_mesh_obj(f"exhaust_{side}_{idx}", bm_ex, mats["cowl_dark"], parent=fuse)
            r = 0.79
            ex.location = (side * math.cos(z_ang) * r, 1.55 - idx * 0.11, math.sin(z_ang) * r - 0.05)
            ex.rotation_euler = (math.radians(-68), 0, side * math.radians(-28))

    # Twin synchronized nose ShKAS barrels
    for side in (-1, 1):
        bm_g = bmesh.new()
        bmesh.ops.create_cone(bm_g, cap_ends=True, segments=10, radius1=0.036, radius2=0.028, depth=0.62)
        bmesh.ops.rotate(bm_g, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "X"), verts=bm_g.verts)
        gun = new_mesh_obj(f"nose_gun_{side}", bm_g, mats["cowl_dark"], parent=fuse)
        gun.location = (side * 0.21, 1.85, 0.73)

    # Cockpit leather coaming rim
    bm_rim = bmesh.new()
    seg_rim = 28
    ring_out = []
    ring_in = []
    for i in range(seg_rim):
        a = 2.0 * math.pi * i / seg_rim
        cx, cy = math.cos(a) * 0.42, math.sin(a) * 0.44 - 0.04
        z_base = 0.58 + 0.06 * math.cos(a * 2)
        ring_out.append(bm_rim.verts.new((cx * 1.16, cy * 1.15, z_base)))
        ring_in.append(bm_rim.verts.new((cx * 0.88, cy * 0.88, z_base + 0.05)))
    for i in range(seg_rim):
        j = (i + 1) % seg_rim
        bm_rim.faces.new((ring_out[i], ring_out[j], ring_in[j], ring_in[i]))
    new_mesh_obj("cockpit_coaming", bm_rim, mats["leather"], parent=fuse)

    # Cockpit interior dark well
    bm_well = bmesh.new()
    bmesh.ops.create_cone(bm_well, cap_ends=True, segments=20, radius1=0.38, radius2=0.40, depth=0.35)
    new_mesh_obj("cockpit_well", bm_well, mats["cowl_dark"], parent=fuse, location=(0.0, -0.05, 0.42))

    # Crisp framed curved windscreen (distinctive I-16 feature!)
    bm_ws = bmesh.new()
    n_arc = 14
    bot_v, top_v = [], []
    for i in range(n_arc + 1):
        a = -math.pi * 0.44 + (math.pi * 0.88) * (i / n_arc)
        x = math.sin(a) * 0.41
        y = math.cos(a) * 0.34 + 0.14
        bot_v.append(bm_ws.verts.new((x, y, 0.63)))
        top_v.append(bm_ws.verts.new((x * 0.78, y - 0.18, 0.92)))
    for i in range(n_arc):
        bm_ws.faces.new((bot_v[i], bot_v[i + 1], top_v[i + 1], top_v[i]))
    new_mesh_obj("windscreen", bm_ws, mats["glass"], parent=fuse)

    # Windscreen metal arch frame
    bm_wf = bmesh.new()
    for i in range(n_arc):
        a0 = -math.pi * 0.44 + (math.pi * 0.88) * (i / n_arc)
        a1 = -math.pi * 0.44 + (math.pi * 0.88) * ((i + 1) / n_arc)
        p0 = Vector((math.sin(a0) * 0.32, math.cos(a0) * 0.34 - 0.04, 0.925))
        p1 = Vector((math.sin(a1) * 0.32, math.cos(a1) * 0.34 - 0.04, 0.925))
        v0 = bm_wf.verts.new(p0 + Vector((0, 0.015, 0.015)))
        v1 = bm_wf.verts.new(p1 + Vector((0, 0.015, 0.015)))
        v2 = bm_wf.verts.new(p1 + Vector((0, -0.015, -0.015)))
        v3 = bm_wf.verts.new(p0 + Vector((0, -0.015, -0.015)))
        bm_wf.faces.new((v0, v1, v2, v3))
    new_mesh_obj("windscreen_frame", bm_wf, mats["cowl_dark"], parent=fuse)

    # Headrest fairing behind pilot
    bm_hr = bmesh.new()
    bmesh.ops.create_uvsphere(bm_hr, u_segments=16, v_segments=10, radius=0.23)
    bmesh.ops.scale(bm_hr, vec=(0.74, 1.55, 0.95), verts=bm_hr.verts)
    new_mesh_obj("headrest", bm_hr, mats["body_top"], parent=fuse, location=(0.0, -0.60, 0.72))

    return fuse


def build_pilot(mats, parent):
    pilot_empty = bpy.data.objects.new("pilot", None)
    link_obj(pilot_empty, parent)
    pilot_empty.location = (0.0, -0.06, 0.56)

    bm_body = bmesh.new()
    bmesh.ops.create_uvsphere(bm_body, u_segments=16, v_segments=12, radius=0.27)
    bmesh.ops.scale(bm_body, vec=(1.05, 0.85, 0.85), verts=bm_body.verts)
    new_mesh_obj("pilot_torso", bm_body, mats["leather"], parent=pilot_empty, location=(0, 0, 0.02))

    bm_head = bmesh.new()
    bmesh.ops.create_uvsphere(bm_head, u_segments=18, v_segments=14, radius=0.23)
    new_mesh_obj("pilot_head", bm_head, mats["skin"], parent=pilot_empty, location=(0, 0.02, 0.31))

    bm_helm = bmesh.new()
    bmesh.ops.create_uvsphere(bm_helm, u_segments=18, v_segments=14, radius=0.246)
    for v in list(bm_helm.verts):
        if v.co.y > 0.11 and v.co.z < 0.06:
            v.co.y *= 0.70
    new_mesh_obj("pilot_helmet", bm_helm, mats["leather"], parent=pilot_empty, location=(0, -0.01, 0.33))

    for side in (-1, 1):
        bm_g = bmesh.new()
        bmesh.ops.create_cone(bm_g, cap_ends=True, segments=14, radius1=0.095, radius2=0.095, depth=0.08)
        bmesh.ops.rotate(bm_g, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "X"), verts=bm_g.verts)
        g_frame = new_mesh_obj(f"pilot_goggle_frame_{side}", bm_g, mats["metal"], parent=pilot_empty)
        g_frame.location = (side * 0.105, 0.21, 0.36)
        g_frame.rotation_euler = (0, 0, side * math.radians(-14))

        bm_l = bmesh.new()
        bmesh.ops.create_uvsphere(bm_l, u_segments=12, v_segments=10, radius=0.075)
        bmesh.ops.scale(bm_l, vec=(1.0, 0.55, 1.0), verts=bm_l.verts)
        lens = new_mesh_obj(f"pilot_goggle_lens_{side}", bm_l, mats["goggle_lens"], parent=pilot_empty)
        lens.location = (side * 0.105, 0.24, 0.36)
        lens.rotation_euler = (0, 0, side * math.radians(-14))

    bm_sc = bmesh.new()
    bmesh.ops.create_uvsphere(bm_sc, u_segments=14, v_segments=10, radius=0.25)
    bmesh.ops.scale(bm_sc, vec=(1.0, 0.9, 0.35), verts=bm_sc.verts)
    new_mesh_obj("pilot_scarf_collar", bm_sc, mats["accent"], parent=pilot_empty, location=(0, 0.0, 0.15))

    bm_tail = bmesh.new()
    bmesh.ops.create_uvsphere(bm_tail, u_segments=12, v_segments=8, radius=0.20)
    bmesh.ops.scale(bm_tail, vec=(0.35, 1.15, 0.18), verts=bm_tail.verts)
    tail_sc = new_mesh_obj("pilot_scarf_tail", bm_tail, mats["accent"], parent=pilot_empty)
    tail_sc.location = (0.12, -0.25, 0.20)
    tail_sc.rotation_euler = (math.radians(10), math.radians(-15), math.radians(-22))

    return pilot_empty


def add_star_decal(name, parent, mats, loc, rot_euler, radius=0.44):
    bm = bmesh.new()
    for r_mul, z_off, mat_idx in [(1.14, 0.0, 1), (0.94, 0.008, 0)]:
        center = bm.verts.new((0, 0, z_off))
        pts = []
        for i in range(10):
            ang = math.pi / 2 + i * (math.pi / 5)
            r = radius * r_mul * (1.0 if i % 2 == 0 else 0.40)
            pts.append(bm.verts.new((math.cos(ang) * r, math.sin(ang) * r, z_off)))
        for i in range(10):
            j = (i + 1) % 10
            f = bm.faces.new((center, pts[i], pts[j]))
            f.material_index = mat_idx

    obj = new_mesh_obj(name, bm, parent=parent, location=loc)
    obj.data.materials.clear()
    obj.data.materials.append(mats["star_red"])
    obj.data.materials.append(mats["star_border"])
    obj.rotation_euler = rot_euler
    return obj


def build_wing(side, mats, root):
    name = "wing_l" if side < 0 else "wing_r"
    pivot = bpy.data.objects.new(name, None)
    link_obj(pivot, root)
    pivot.location = (side * 0.65, 0.48, -0.22)

    bm = bmesh.new()
    # Smooth 13-station elliptical toy wing from root to tip (total wingspan 9.0 m)
    span_stations = [
        (0.00, 2.02, 0.23, 0.05, 0.00),
        (0.45, 1.98, 0.22, 0.03, 0.025),
        (1.00, 1.90, 0.21, 0.00, 0.055),
        (1.60, 1.78, 0.19, -0.04, 0.090),
        (2.20, 1.62, 0.17, -0.08, 0.125),
        (2.75, 1.44, 0.15, -0.12, 0.160),
        (3.20, 1.24, 0.13, -0.15, 0.188),
        (3.52, 1.00, 0.10, -0.18, 0.208),
        (3.72, 0.74, 0.08, -0.20, 0.222),
        (3.82, 0.48, 0.05, -0.21, 0.228),
        (3.86, 0.24, 0.03, -0.21, 0.232),
    ]

    n_airfoil = 20
    rings = []
    for s, chord, thick, y_sweep, z_dihedral in span_stations:
        ring = []
        x = side * s
        for i in range(n_airfoil):
            t = 2.0 * math.pi * i / n_airfoil
            y_local = (math.cos(t) * 0.5 + 0.08) * chord + y_sweep
            camber = 0.04 * thick * (1.0 - (math.cos(t)) ** 2)
            z_local = math.sin(t) * thick * (0.65 + 0.35 * math.cos(t)) + camber + z_dihedral
            ring.append(bm.verts.new((x, y_local, z_local)))
        rings.append(ring)

    for r_i in range(len(rings) - 1):
        r0 = rings[r_i]
        r1 = rings[r_i + 1]
        for i in range(n_airfoil):
            j = (i + 1) % n_airfoil
            if side > 0:
                bm.faces.new((r0[i], r0[j], r1[j], r1[i]))
            else:
                bm.faces.new((r0[j], r0[i], r1[i], r1[j]))

    if side > 0:
        bm.faces.new(reversed(rings[0]))
        bm.faces.new(rings[-1])
    else:
        bm.faces.new(rings[0])
        bm.faces.new(reversed(rings[-1]))

    wing_mesh = new_mesh_obj(f"{name}_mesh", bm, parent=pivot)
    split_top_bottom_materials(wing_mesh, mats["body_top"], mats["body_bottom"], z_threshold=-0.02)

    # Wing ShKAS barrel
    bm_wg = bmesh.new()
    bmesh.ops.create_cone(bm_wg, cap_ends=True, segments=10, radius1=0.040, radius2=0.028, depth=0.68)
    bmesh.ops.rotate(bm_wg, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "X"), verts=bm_wg.verts)
    wg = new_mesh_obj(f"{name}_shkas", bm_wg, mats["cowl_dark"], parent=pivot)
    wg.location = (side * 1.55, 1.02, 0.09)

    # Flush red stars positioned neatly over flat middle chord
    add_star_decal(
        f"{name}_star_top",
        pivot,
        mats,
        loc=(side * 2.20, 0.18, 0.282),
        rot_euler=(math.radians(-1.5), side * math.radians(-3.4), 0.0),
        radius=0.38,
    )
    add_star_decal(
        f"{name}_star_bot",
        pivot,
        mats,
        loc=(side * 2.20, 0.18, 0.012),
        rot_euler=(math.pi + math.radians(-1.0), side * math.radians(3.4), 0.0),
        radius=0.38,
    )

    # Tapered airfoil-wedge Aileron tucked tightly behind trailing edge
    ail_name = "aileron_l" if side < 0 else "aileron_r"
    ail_pivot = bpy.data.objects.new(ail_name, None)
    link_obj(ail_pivot, pivot)
    ail_pivot.location = (side * 2.55, -0.69, 0.145)
    ail_pivot.rotation_euler = (0.0, side * math.radians(-3.3), side * math.radians(-7.5))
    bm_a = build_tapered_control_surface(ail_name, 1.28, 0.34, 0.06)
    ail_mesh = new_mesh_obj(f"{ail_name}_mesh", bm_a, parent=ail_pivot)
    split_top_bottom_materials(ail_mesh, mats["body_top"], mats["body_bottom"], z_threshold=-0.01)

    # Tapered airfoil-wedge Flap tucked tightly behind inner trailing edge
    flap_name = "flap_l" if side < 0 else "flap_r"
    flap_pivot = bpy.data.objects.new(flap_name, None)
    link_obj(flap_pivot, pivot)
    flap_pivot.location = (side * 0.96, -0.75, 0.06)
    flap_pivot.rotation_euler = (0.0, side * math.radians(-3.2), side * math.radians(-5.0))
    bm_f = build_tapered_control_surface(flap_name, 1.24, 0.36, 0.065)
    flap_mesh = new_mesh_obj(f"{flap_name}_mesh", bm_f, parent=flap_pivot)
    split_top_bottom_materials(flap_mesh, mats["body_top"], mats["body_bottom"], z_threshold=0.0)

    # Retractable landing gear
    gear_name = "gear_l" if side < 0 else "gear_r"
    gear_pivot = bpy.data.objects.new(gear_name, None)
    link_obj(gear_pivot, pivot)
    gear_pivot.location = (side * 0.58, 0.42, -0.05)

    bm_st = bmesh.new()
    bmesh.ops.create_cone(bm_st, cap_ends=True, segments=10, radius1=0.055, radius2=0.045, depth=0.92)
    st = new_mesh_obj(f"{gear_name}_strut", bm_st, mats["metal"], parent=gear_pivot)
    st.location = (side * 0.14, 0.0, -0.45)
    st.rotation_euler = (0.0, side * math.radians(-16), 0.0)

    # Diagonal brace strut
    bm_br = bmesh.new()
    bmesh.ops.create_cone(bm_br, cap_ends=True, segments=8, radius1=0.032, radius2=0.032, depth=0.68)
    br = new_mesh_obj(f"{gear_name}_brace", bm_br, mats["metal"], parent=gear_pivot)
    br.location = (side * -0.06, -0.10, -0.35)
    br.rotation_euler = (math.radians(16), side * math.radians(32), 0.0)

    bm_door = bmesh.new()
    bmesh.ops.create_cube(bm_door, size=1.0)
    bmesh.ops.scale(bm_door, vec=(0.05, 0.24, 0.70), verts=bm_door.verts)
    door = new_mesh_obj(f"{gear_name}_door", bm_door, mats["body_bottom"], parent=gear_pivot)
    door.location = (side * 0.18, 0.0, -0.41)
    door.rotation_euler = (0.0, side * math.radians(-16), 0.0)

    bm_tire = bmesh.new()
    bmesh.ops.create_cone(bm_tire, cap_ends=True, segments=22, radius1=0.31, radius2=0.31, depth=0.19)
    bmesh.ops.rotate(bm_tire, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "Y"), verts=bm_tire.verts)
    tire = new_mesh_obj(f"{gear_name}_tire", bm_tire, mats["rubber"], parent=gear_pivot)
    tire.location = (side * 0.29, 0.02, -0.88)

    bm_hub = bmesh.new()
    bmesh.ops.create_cone(bm_hub, cap_ends=True, segments=16, radius1=0.16, radius2=0.16, depth=0.21)
    bmesh.ops.rotate(bm_hub, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "Y"), verts=bm_hub.verts)
    hub = new_mesh_obj(f"{gear_name}_hub", bm_hub, mats["metal"], parent=gear_pivot)
    hub.location = (side * 0.29, 0.02, -0.88)

    return pivot


def build_tail(mats, root):
    for side in (-1, 1):
        h_name = "tail_h_l" if side < 0 else "tail_h_r"
        h_pivot = bpy.data.objects.new(h_name, None)
        link_obj(h_pivot, root)
        h_pivot.location = (side * 0.16, -2.35, 0.08)

        bm_h = bmesh.new()
        stations = [
            (0.00, 0.85, 0.09, 0.02),
            (0.45, 0.78, 0.08, -0.02),
            (0.92, 0.65, 0.07, -0.07),
            (1.24, 0.48, 0.05, -0.12),
            (1.42, 0.25, 0.03, -0.15),
        ]
        rings = []
        n_seg = 16
        for s, chord, thick, y_sw in stations:
            ring = []
            for i in range(n_seg):
                t = 2.0 * math.pi * i / n_seg
                y = math.cos(t) * 0.5 * chord + y_sw
                z = math.sin(t) * thick
                ring.append(bm_h.verts.new((side * s, y, z)))
            rings.append(ring)
        for ri in range(len(rings) - 1):
            r0, r1 = rings[ri], rings[ri + 1]
            for i in range(n_seg):
                j = (i + 1) % n_seg
                if side > 0:
                    bm_h.faces.new((r0[i], r0[j], r1[j], r1[i]))
                else:
                    bm_h.faces.new((r0[j], r0[i], r1[i], r1[j]))
        if side > 0:
            bm_h.faces.new(reversed(rings[0]))
            bm_h.faces.new(rings[-1])
        else:
            bm_h.faces.new(rings[0])
            bm_h.faces.new(reversed(rings[-1]))

        hm = new_mesh_obj(f"{h_name}_mesh", bm_h, parent=h_pivot)
        split_top_bottom_materials(hm, mats["body_top"], mats["body_bottom"], z_threshold=0.0)

        # Tapered streamlined Elevator tucked right at trailing edge
        el_name = "elevator_l" if side < 0 else "elevator_r"
        el_pivot = bpy.data.objects.new(el_name, None)
        link_obj(el_pivot, h_pivot)
        el_pivot.location = (side * 0.68, -0.32, 0.0)
        el_pivot.rotation_euler = (0.0, 0.0, side * math.radians(-8.0))
        bm_el = build_tapered_control_surface(el_name, 1.10, 0.30, 0.05)
        el_m = new_mesh_obj(f"{el_name}_mesh", bm_el, parent=el_pivot)
        split_top_bottom_materials(el_m, mats["body_top"], mats["body_bottom"], z_threshold=0.0)

    # Vertical tail fin
    v_pivot = bpy.data.objects.new("tail_v", None)
    link_obj(v_pivot, root)
    v_pivot.location = (0.0, -2.40, 0.14)

    bm_v = bmesh.new()
    v_stations = [
        (0.00, 0.96, 0.10, 0.04),
        (0.35, 0.88, 0.09, -0.02),
        (0.72, 0.72, 0.08, -0.10),
        (1.02, 0.50, 0.06, -0.18),
        (1.18, 0.26, 0.03, -0.24),
    ]
    v_rings = []
    n_seg = 16
    for z, chord, thick, y_sw in v_stations:
        ring = []
        for i in range(n_seg):
            t = 2.0 * math.pi * i / n_seg
            y = math.cos(t) * 0.5 * chord + y_sw
            x = math.sin(t) * thick
            ring.append(bm_v.verts.new((x, y, z)))
        v_rings.append(ring)
    for ri in range(len(v_rings) - 1):
        r0, r1 = v_rings[ri], v_rings[ri + 1]
        for i in range(n_seg):
            j = (i + 1) % n_seg
            bm_v.faces.new((r0[i], r0[j], r1[j], r1[i]))
    bm_v.faces.new(reversed(v_rings[0]))
    bm_v.faces.new(v_rings[-1])
    new_mesh_obj("tail_v_mesh", bm_v, mats["body_top"], parent=v_pivot)

    add_star_decal(
        "tail_v_star_l",
        v_pivot,
        mats,
        loc=(-0.095, -0.04, 0.52),
        rot_euler=(math.pi / 2, 0.0, -math.pi / 2),
        radius=0.25,
    )
    add_star_decal(
        "tail_v_star_r",
        v_pivot,
        mats,
        loc=(0.095, -0.04, 0.52),
        rot_euler=(math.pi / 2, 0.0, math.pi / 2),
        radius=0.25,
    )

    # Streamlined tapered Rudder tucked neatly at fin trailing edge
    rud_pivot = bpy.data.objects.new("rudder", None)
    link_obj(rud_pivot, v_pivot)
    rud_pivot.location = (0.0, -0.44, 0.54)
    rud_pivot.rotation_euler = (math.radians(-11.0), 0.0, 0.0)
    bm_r = build_tapered_control_surface("rudder", 0.92, 0.34, 0.055, is_vertical=True)
    new_mesh_obj("rudder_mesh", bm_r, mats["body_top"], parent=rud_pivot)

    # Tail wheel
    gt_pivot = bpy.data.objects.new("gear_tail", None)
    link_obj(gt_pivot, root)
    gt_pivot.location = (0.0, -2.52, -0.22)
    bm_gt = bmesh.new()
    bmesh.ops.create_cone(bm_gt, cap_ends=True, segments=14, radius1=0.11, radius2=0.11, depth=0.07)
    bmesh.ops.rotate(bm_gt, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "Y"), verts=bm_gt.verts)
    new_mesh_obj("gear_tail_wheel", bm_gt, mats["rubber"], parent=gt_pivot, location=(0, 0, -0.12))


def build_propeller(mats, root):
    prop_pivot = bpy.data.objects.new("propeller", None)
    link_obj(prop_pivot, root)
    prop_pivot.location = (0.0, 2.52, 0.0)

    bm_sp = bmesh.new()
    bmesh.ops.create_uvsphere(bm_sp, u_segments=22, v_segments=14, radius=0.25)
    bmesh.ops.scale(bm_sp, vec=(1.0, 1.55, 1.0), verts=bm_sp.verts)
    new_mesh_obj("prop_spinner", bm_sp, mats["accent"], parent=prop_pivot, location=(0, 0.14, 0))

    for side in (-1, 1):
        bm_b = bmesh.new()
        bmesh.ops.create_uvsphere(bm_b, u_segments=14, v_segments=10, radius=0.56)
        bmesh.ops.scale(bm_b, vec=(0.24, 0.06, 1.0), verts=bm_b.verts)
        bmesh.ops.translate(bm_b, vec=(0, 0, side * 0.57), verts=bm_b.verts)
        blade = new_mesh_obj(f"prop_blade_{side}", bm_b, mats["metal"], parent=prop_pivot)
        blade.location = (0, 0.08, 0)
        blade.rotation_euler = (0.0, side * math.radians(18), 0.0)

        bm_tip = bmesh.new()
        bmesh.ops.create_uvsphere(bm_tip, u_segments=10, v_segments=8, radius=0.14)
        bmesh.ops.scale(bm_tip, vec=(0.80, 0.26, 1.0), verts=bm_tip.verts)
        tip = new_mesh_obj(f"prop_tip_{side}", bm_tip, mats["yellow_tip"], parent=blade)
        tip.location = (0, 0, side * 1.03)

    bm_blur = bmesh.new()
    bmesh.ops.create_cone(bm_blur, cap_ends=True, segments=32, radius1=1.14, radius2=1.14, depth=0.015)
    bmesh.ops.rotate(bm_blur, cent=(0, 0, 0), matrix=Matrix.Rotation(math.pi / 2, 3, "X"), verts=bm_blur.verts)
    new_mesh_obj("prop_blur", bm_blur, mats["prop_blur"], parent=root, location=(0.0, 2.60, 0.0))


def build_i16():
    clear_scene()
    mats = create_materials()
    root = bpy.data.objects.new("I16_Root", None)
    link_obj(root)

    fuse = build_fuselage(mats, root)
    build_pilot(mats, fuse)
    build_wing(-1, mats, root)
    build_wing(1, mats, root)
    build_tail(mats, root)
    build_propeller(mats, root)
    return root


def apply_cleanup():
    for obj in bpy.data.objects:
        if obj.type == "MESH":
            set_smooth(obj)


def export_glb(out_path):
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        use_selection=False,
    )
    print(f"Exported GLB to {out_path} ({os.path.getsize(out_path)} bytes)")


def render_previews(preview_dir):
    os.makedirs(preview_dir, exist_ok=True)
    scene = bpy.context.scene
    # Hide prop_blur in static preview so blades are crisp; runtime controls prop_blur visibility by RPM!
    pb = bpy.data.objects.get("prop_blur")
    if pb:
        pb.hide_render = True

    available_engines = {e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items}
    for candidate in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE", "CYCLES"):
        if candidate in available_engines:
            scene.render.engine = candidate
            break

    scene.render.resolution_x = 960
    scene.render.resolution_y = 640
    scene.render.image_settings.file_format = "PNG"

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    bg = world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.45, 0.72, 0.95, 1.0)
        bg.inputs["Strength"].default_value = 0.85

    sun_data = bpy.data.lights.new("KeySun", type="SUN")
    sun_data.energy = 3.5
    sun_obj = bpy.data.objects.new("KeySun", sun_data)
    bpy.context.collection.objects.link(sun_obj)
    sun_obj.rotation_euler = (math.radians(48), math.radians(15), math.radians(-35))

    fill_data = bpy.data.lights.new("FillArea", type="AREA")
    fill_data.energy = 90.0
    fill_data.size = 6.0
    fill_obj = bpy.data.objects.new("FillArea", fill_data)
    bpy.context.collection.objects.link(fill_obj)
    fill_obj.location = (-4.0, 5.0, -3.5)
    fill_obj.rotation_euler = (math.radians(125), 0, math.radians(-35))

    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 42
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    target = Vector((0.0, 0.0, 0.1))
    shots = [
        ("front_34.png", Vector((6.0, 6.4, 2.8))),
        ("rear_34.png", Vector((-5.6, -6.0, 3.0))),
        ("side.png", Vector((8.4, 0.0, 0.7))),
        ("top.png", Vector((0.0, -0.3, 10.2))),
    ]

    for fname, pos in shots:
        cam_obj.location = pos
        cam_obj.rotation_euler = (target - pos).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(preview_dir, fname)
        bpy.ops.render.render(write_still=True)

    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    scene.render.film_transparent = True
    cam_obj.location = Vector((4.6, 5.4, 4.0))
    cam_obj.rotation_euler = (Vector((0, 0.1, 0.1)) - cam_obj.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = os.path.join(preview_dir, "badge_raw.png")
    bpy.ops.render.render(write_still=True)


def main():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    glb_out = argv[0] if len(argv) > 0 else "d:/battle-game/public/assets/models/i16_type10.glb"
    preview_dir = argv[1] if len(argv) > 1 else None

    build_i16()
    apply_cleanup()
    export_glb(glb_out)
    if preview_dir:
        render_previews(preview_dir)


if __name__ == "__main__":
    main()

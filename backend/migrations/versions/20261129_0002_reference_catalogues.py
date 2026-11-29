"""Reference catalogues: Jammu & Kashmir districts, resource types, specialties, service types.

District centroids are approximate district headquarters coordinates (public geographic information).
Catalogue codes are stable identifiers used by integrations and matching — never rename, only deactivate.
Freshness defaults are provisional operational settings, to be confirmed with pilot hospitals.

Revision ID: 0002
Revises: 0001
Create Date: 2026-11-29
"""
from __future__ import annotations

import uuid

import sqlalchemy as sa
from alembic import op

revision = "0002"
down_revision = "0001"
branch_labels = None
depends_on = None

STATES = [("JK", "Jammu and Kashmir")]

# (code, name, division, lat, lon)
JK_DISTRICTS = [
    ("JK-JMU", "Jammu", "Jammu", 32.7266, 74.8570),
    ("JK-SMB", "Samba", "Jammu", 32.5625, 75.1199),
    ("JK-KTH", "Kathua", "Jammu", 32.3863, 75.5173),
    ("JK-UDH", "Udhampur", "Jammu", 32.9160, 75.1416),
    ("JK-RSI", "Reasi", "Jammu", 33.0809, 74.8326),
    ("JK-DDA", "Doda", "Jammu", 33.1458, 75.5480),
    ("JK-KTW", "Kishtwar", "Jammu", 33.3116, 75.7662),
    ("JK-RMB", "Ramban", "Jammu", 33.2420, 75.2383),
    ("JK-RJR", "Rajouri", "Jammu", 33.3760, 74.3122),
    ("JK-PNC", "Poonch", "Jammu", 33.7728, 74.0927),
    ("JK-SGR", "Srinagar", "Kashmir", 34.0837, 74.7973),
    ("JK-BDG", "Budgam", "Kashmir", 34.0150, 74.7170),
    ("JK-ANT", "Anantnag", "Kashmir", 33.7311, 75.1487),
    ("JK-PLW", "Pulwama", "Kashmir", 33.8716, 74.8946),
    ("JK-SPN", "Shopian", "Kashmir", 33.7170, 74.8340),
    ("JK-KLG", "Kulgam", "Kashmir", 33.6450, 75.0190),
    ("JK-GBL", "Ganderbal", "Kashmir", 34.2268, 74.7743),
    ("JK-BRM", "Baramulla", "Kashmir", 34.1980, 74.3636),
    ("JK-BDP", "Bandipora", "Kashmir", 34.4170, 74.6430),
    ("JK-KPW", "Kupwara", "Kashmir", 34.5262, 74.2546),
]

# (code, name, category, default_freshness_minutes, is_critical, sort_order)
RESOURCE_TYPES = [
    ("ICU_BED", "ICU bed", "BED", 30, True, 10),
    ("EMERGENCY_BED", "Emergency bed", "BED", 30, True, 20),
    ("HDU_BED", "High-dependency bed", "BED", 60, False, 30),
    ("NICU_BED", "NICU bed", "BED", 60, True, 40),
    ("PICU_BED", "PICU bed", "BED", 60, True, 50),
    ("GENERAL_BED", "General ward bed", "BED", 120, False, 60),
    ("MATERNITY_BED", "Maternity bed", "BED", 120, False, 70),
    ("ISOLATION_BED", "Isolation bed", "BED", 120, False, 80),
    ("BURN_BED", "Burns unit bed", "BED", 120, False, 90),
    ("PRIVATE_ROOM", "Private room", "BED", 240, False, 100),
    ("VENTILATOR", "Ventilator", "EQUIPMENT", 30, True, 200),
    ("OXYGEN_SUPPORT", "Oxygen-supported bed / concentrator", "EQUIPMENT", 60, True, 210),
    ("CARDIAC_MONITOR", "Cardiac monitor", "EQUIPMENT", 120, False, 220),
    ("DEFIBRILLATOR", "Defibrillator", "EQUIPMENT", 720, False, 230),
    ("DIALYSIS_MACHINE", "Dialysis machine", "EQUIPMENT", 240, False, 240),
    ("CATH_LAB", "Cardiac catheterisation lab", "EQUIPMENT", 240, True, 250),
    ("OPERATION_THEATRE", "Operation theatre", "EQUIPMENT", 120, True, 260),
    ("CT_SCAN", "CT scanner", "EQUIPMENT", 720, True, 270),
    ("MRI", "MRI scanner", "EQUIPMENT", 720, False, 280),
    ("XRAY", "X-ray", "EQUIPMENT", 720, False, 290),
    ("ULTRASOUND", "Ultrasound", "EQUIPMENT", 720, False, 300),
]

SPECIALTIES = [
    ("EMERGENCY_MEDICINE", "Emergency medicine"), ("GENERAL_MEDICINE", "General medicine"),
    ("CRITICAL_CARE", "Critical care"), ("CARDIOLOGY", "Cardiology"), ("NEUROLOGY", "Neurology"),
    ("NEUROSURGERY", "Neurosurgery"), ("GENERAL_SURGERY", "General surgery"),
    ("TRAUMA_SURGERY", "Trauma surgery"), ("ORTHOPAEDICS", "Orthopaedics"), ("PAEDIATRICS", "Paediatrics"),
    ("NEONATOLOGY", "Neonatology"), ("OBSTETRICS_GYNAECOLOGY", "Obstetrics & gynaecology"),
    ("PULMONOLOGY", "Pulmonology"), ("NEPHROLOGY", "Nephrology"), ("GASTROENTEROLOGY", "Gastroenterology"),
    ("UROLOGY", "Urology"), ("ONCOLOGY", "Oncology"), ("BURNS_PLASTIC_SURGERY", "Burns & plastic surgery"),
    ("PSYCHIATRY", "Psychiatry"), ("ENT", "Ear, nose & throat"), ("OPHTHALMOLOGY", "Ophthalmology"),
    ("DERMATOLOGY", "Dermatology"), ("ANAESTHESIOLOGY", "Anaesthesiology"), ("RADIOLOGY", "Radiology"),
    ("PATHOLOGY", "Pathology"), ("DENTISTRY", "Dentistry"),
]

# (code, name, category)
SERVICE_TYPES = [
    ("EMERGENCY_DEPARTMENT", "Emergency department (24x7)", "EMERGENCY"),
    ("TRAUMA_CENTRE", "Trauma centre", "EMERGENCY"),
    ("AMBULANCE", "Ambulance service", "EMERGENCY"),
    ("INTENSIVE_CARE", "Intensive care unit", "CLINICAL"),
    ("NEONATAL_CARE", "Neonatal intensive care", "CLINICAL"),
    ("CARDIAC_CATH", "Cardiac catheterisation / angioplasty", "CLINICAL"),
    ("STROKE_CARE", "Stroke care (thrombolysis)", "CLINICAL"),
    ("DIALYSIS", "Dialysis", "CLINICAL"),
    ("LABOUR_DELIVERY", "Labour & delivery", "CLINICAL"),
    ("CAESAREAN_SECTION", "Emergency caesarean section", "CLINICAL"),
    ("BURNS_CARE", "Burns care", "CLINICAL"),
    ("SURGERY", "Surgical services", "CLINICAL"),
    ("OUTPATIENT", "Outpatient department (OPD)", "CLINICAL"),
    ("BLOOD_BANK", "Blood bank", "SUPPORT"),
    ("LABORATORY", "Laboratory", "SUPPORT"),
    ("PHARMACY", "Pharmacy", "SUPPORT"),
    ("RADIOLOGY_IMAGING", "Radiology & imaging", "SUPPORT"),
]


def upgrade() -> None:
    conn = op.get_bind()
    conn.execute(sa.text("INSERT INTO states (code, name) VALUES (:c, :n)"),
                 [{"c": c, "n": n} for c, n in STATES])
    conn.execute(
        sa.text("INSERT INTO districts (id, state_code, code, name, division, centroid) VALUES "
                "(:id, 'JK', :code, :name, :division, ST_SetSRID(ST_MakePoint(:lon, :lat), 4326)::geography)"),
        [{"id": uuid.uuid4(), "code": c, "name": n, "division": d, "lat": lat, "lon": lon}
         for c, n, d, lat, lon in JK_DISTRICTS])
    conn.execute(
        sa.text("INSERT INTO resource_types (code, name, category, unit, default_freshness_minutes, is_critical, "
                "sort_order, is_active) VALUES (:c, :n, :cat, 'count', :f, :crit, :o, true)"),
        [{"c": c, "n": n, "cat": cat, "f": f, "crit": crit, "o": o} for c, n, cat, f, crit, o in RESOURCE_TYPES])
    conn.execute(sa.text("INSERT INTO specialties (code, name, sort_order) VALUES (:c, :n, :o)"),
                 [{"c": c, "n": n, "o": i * 10} for i, (c, n) in enumerate(SPECIALTIES)])
    conn.execute(sa.text("INSERT INTO service_types (code, name, category, sort_order) VALUES (:c, :n, :cat, :o)"),
                 [{"c": c, "n": n, "cat": cat, "o": i * 10} for i, (c, n, cat) in enumerate(SERVICE_TYPES)])


def downgrade() -> None:
    conn = op.get_bind()
    conn.execute(sa.text("DELETE FROM service_types WHERE code = ANY(:c)"), {"c": [r[0] for r in SERVICE_TYPES]})
    conn.execute(sa.text("DELETE FROM specialties WHERE code = ANY(:c)"), {"c": [r[0] for r in SPECIALTIES]})
    conn.execute(sa.text("DELETE FROM resource_types WHERE code = ANY(:c)"), {"c": [r[0] for r in RESOURCE_TYPES]})
    conn.execute(sa.text("DELETE FROM districts WHERE code = ANY(:c)"), {"c": [r[0] for r in JK_DISTRICTS]})
    conn.execute(sa.text("DELETE FROM states WHERE code = ANY(:c)"), {"c": [r[0] for r in STATES]})

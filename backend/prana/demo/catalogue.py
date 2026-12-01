# ruff: noqa: E501  (data table)
"""Synthetic hospital network for development and demonstrations.

Every facility here is FICTIONAL: names are invented (none is a real hospital), locations are real towns of Jammu &
Kashmir so routing and distances behave realistically, and phone numbers use a subscriber range that cannot be dialled
(a subscriber number never starts with 0). All records the seeder creates are flagged ``is_synthetic``.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Facility:
    key: str
    name: str
    district: str
    type: str
    ownership: str
    town: str
    lat: float
    lon: float
    pincode: str
    street: str
    std: str  # STD code without the leading 0
    style: str = "portal"  # portal | hmis | api | stale  (how the facility reports availability)
    focus: frozenset[str] = field(default_factory=frozenset)


def _f(*args, focus: tuple[str, ...] = (), **kw) -> Facility:
    return Facility(*args, focus=frozenset(focus), **kw)


FACILITIES: list[Facility] = [
    # ---- Jammu division -------------------------------------------------------------------------------------------
    _f("tims", "Tawi Institute of Medical Sciences", "JK-JMU", "MEDICAL_COLLEGE", "CHARITABLE", "Jammu",
       32.7392, 74.8655, "180001", "Canal Road, Bakshi Nagar", "191", style="hmis",
       focus=("teaching", "trauma", "heart", "maternity", "children", "burns")),
    _f("trikuta-heart", "Trikuta Heart & Vascular Institute", "JK-JMU", "SUPER_SPECIALTY", "PRIVATE", "Jammu",
       32.6935, 74.8655, "180012", "Sector 3, Trikuta Nagar", "191", style="hmis", focus=("heart", "neuro")),
    _f("bahu-fort", "Bahu Fort Multispeciality Hospital", "JK-JMU", "MULTI_SPECIALTY", "PRIVATE", "Jammu",
       32.7046, 74.8787, "180012", "Near Bahu Plaza", "191", focus=("maternity",)),
    _f("channi-mch", "Channi Mother & Child Hospital", "JK-JMU", "MULTI_SPECIALTY", "CHARITABLE", "Jammu",
       32.6882, 74.8830, "180015", "Sector C, Channi Himmat", "191", style="api", focus=("maternity", "children")),
    _f("nagrota-trauma", "Nagrota Highway Trauma Centre", "JK-JMU", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Nagrota",
       32.7790, 74.9070, "181221", "NH-44, Nagrota", "191", focus=("trauma", "highway")),
    _f("akhnoor", "Akhnoor Riverside Hospital", "JK-JMU", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Akhnoor",
       32.8695, 74.7360, "181201", "Near Bus Stand, Akhnoor", "1924", focus=("maternity",)),
    _f("suchetgarh", "Suchetgarh Border Health Centre", "JK-JMU", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "R.S. Pura",
       32.6090, 74.7300, "181102", "Main Bazaar, R.S. Pura", "1923"),
    _f("samba-valley", "Samba Valley Hospital", "JK-SMB", "MULTI_SPECIALTY", "PRIVATE", "Samba",
       32.5640, 75.1180, "184121", "NH-44, Samba", "1923", focus=("highway",)),
    _f("vijaypur", "Vijaypur Care Centre", "JK-SMB", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "Vijaypur",
       32.5575, 75.0190, "184120", "Main Road, Vijaypur", "1923"),
    _f("ravi-lifeline", "Ravi Lifeline Hospital", "JK-KTH", "MULTI_SPECIALTY", "PRIVATE", "Kathua",
       32.3720, 75.5180, "184101", "College Road, Kathua", "1922", style="api", focus=("maternity", "trauma")),
    _f("billawar", "Billawar Hill Health Centre", "JK-KTH", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "Billawar",
       32.6160, 75.6100, "184204", "Hospital Road, Billawar", "1921", style="stale"),
    _f("hiranagar", "Hiranagar Sewa Sadan", "JK-KTH", "PRIMARY_HEALTH_CENTRE", "CHARITABLE", "Hiranagar",
       32.4560, 75.2720, "184142", "Ward 4, Hiranagar", "1922"),
    _f("devika", "Devika Multispeciality Hospital", "JK-UDH", "MULTI_SPECIALTY", "PRIVATE", "Udhampur",
       32.9200, 75.1390, "182101", "Dhar Road, Udhampur", "1992", focus=("maternity", "trauma")),
    _f("chenani", "Chenani Highway Care Centre", "JK-UDH", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "Chenani",
       33.0290, 75.2800, "182141", "NH-44, Chenani", "1992", focus=("highway",)),
    _f("ramnagar", "Ramnagar Health Centre", "JK-UDH", "PRIMARY_HEALTH_CENTRE", "PUBLIC", "Ramnagar",
       32.8080, 75.3100, "182122", "Tehsil Road, Ramnagar", "1992"),
    _f("trikuta-foothills", "Trikuta Foothills Hospital", "JK-RSI", "MULTI_SPECIALTY", "CHARITABLE", "Katra",
       32.9930, 74.9340, "182301", "Banganga Road, Katra", "1991", style="hmis", focus=("pilgrim", "heart")),
    _f("chenab-bridge", "Chenab Bridge Hospital", "JK-RSI", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Reasi",
       33.0820, 74.8360, "182311", "Main Town, Reasi", "1991", focus=("maternity",)),
    _f("pir-panjal", "Pir Panjal Medical Centre", "JK-RJR", "MULTI_SPECIALTY", "PRIVATE", "Rajouri",
       33.3770, 74.3130, "185131", "Jawahar Nagar, Rajouri", "1962", focus=("maternity", "trauma", "children")),
    _f("nowshera", "Nowshera Frontier Hospital", "JK-RJR", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Nowshera",
       33.1530, 74.2330, "185151", "Main Chowk, Nowshera", "1960"),
    _f("sunderbani", "Sunderbani Health Centre", "JK-RJR", "PRIMARY_HEALTH_CENTRE", "PUBLIC", "Sunderbani",
       33.0400, 74.4920, "185153", "NH-144A, Sunderbani", "1960"),
    _f("poonch-valley", "Poonch Valley Hospital", "JK-PNC", "MULTI_SPECIALTY", "CHARITABLE", "Poonch",
       33.7720, 74.0950, "185101", "Main Bazaar, Poonch", "1965", focus=("maternity",)),
    _f("mendhar", "Mendhar Care Centre", "JK-PNC", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "Mendhar",
       33.6010, 74.1300, "185211", "Hospital Road, Mendhar", "1969"),
    _f("chenab-valley", "Chenab Valley Hospital", "JK-DDA", "MULTI_SPECIALTY", "PUBLIC_PRIVATE_PARTNERSHIP", "Doda",
       33.1460, 75.5470, "182202", "Hospital Road, Doda", "1996", focus=("maternity", "trauma")),
    _f("bhaderwah", "Bhaderwah Mountain Health Centre", "JK-DDA", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "Bhaderwah",
       32.9790, 75.7120, "182222", "Seri Bazaar, Bhaderwah", "1997"),
    _f("banihal", "Banihal Highway Trauma Centre", "JK-RMB", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Banihal",
       33.4330, 75.1990, "182139", "NH-44, Banihal", "1998", focus=("trauma", "highway")),
    _f("ramban", "Ramban Riverside Health Centre", "JK-RMB", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "Ramban",
       33.2440, 75.2380, "182144", "Chenab Road, Ramban", "1998", focus=("highway",)),
    _f("chowgan", "Chowgan Hospital", "JK-KTW", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Kishtwar",
       33.3130, 75.7670, "182204", "Chowgan Ground Road, Kishtwar", "1995", focus=("maternity",)),
    # ---- Kashmir division -----------------------------------------------------------------------------------------
    _f("cims", "Chinar Institute of Medical Sciences", "JK-SGR", "MEDICAL_COLLEGE", "CHARITABLE", "Srinagar",
       34.0705, 74.7680, "190018", "Bypass Road, Bemina", "194", style="hmis",
       focus=("teaching", "trauma", "heart", "maternity", "children", "burns")),
    _f("dal-view", "Dal View Super Speciality Hospital", "JK-SGR", "SUPER_SPECIALTY", "PRIVATE", "Srinagar",
       34.0755, 74.8295, "190001", "Boulevard Road, Dalgate", "194", style="hmis", focus=("heart", "neuro")),
    _f("zabarwan", "Zabarwan Trauma & Orthopaedic Centre", "JK-SGR", "SUPER_SPECIALTY", "PRIVATE", "Srinagar",
       34.0310, 74.7905, "190015", "Bypass Road, Nowgam", "194", style="api", focus=("trauma", "burns")),
    _f("hazratbal-children", "Hazratbal Children's Hospital", "JK-SGR", "MULTI_SPECIALTY", "CHARITABLE", "Srinagar",
       34.1290, 74.8400, "190006", "Naseem Bagh Road, Hazratbal", "194", focus=("children",)),
    _f("nishat-maternity", "Nishat Women & Maternity Hospital", "JK-SGR", "MULTI_SPECIALTY", "PRIVATE", "Srinagar",
       34.1235, 74.8780, "190021", "Boulevard Road, Nishat", "194", focus=("maternity",)),
    _f("jhelum-valley", "Jhelum Valley Multispeciality Hospital", "JK-SGR", "MULTI_SPECIALTY", "PRIVATE",
       "Srinagar", 34.0790, 74.7995, "190010", "Karan Nagar", "194", focus=("maternity",)),
    _f("shalimar", "Shalimar Community Hospital", "JK-SGR", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "Srinagar",
       34.1480, 74.8720, "190025", "Shalimar Road", "194"),
    _f("sindh-valley", "Sindh Valley Hospital", "JK-GBL", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Ganderbal",
       34.2270, 74.7760, "191201", "Duderhama, Ganderbal", "194", focus=("maternity",)),
    _f("sonamarg", "Sonamarg Mountain Aid Centre", "JK-GBL", "PRIMARY_HEALTH_CENTRE", "PUBLIC", "Sonamarg",
       34.3020, 75.2930, "191202", "Main Market, Sonamarg", "194", focus=("pilgrim",)),
    _f("karewa", "Karewa Hospital", "JK-BDG", "MULTI_SPECIALTY", "PRIVATE", "Budgam",
       34.0210, 74.7230, "191111", "Main Road, Budgam", "1951", focus=("maternity",)),
    _f("charar", "Charar-e-Sharif Health Centre", "JK-BDG", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "Charar-e-Sharif",
       33.8620, 74.7720, "191112", "Shrine Road, Charar-e-Sharif", "1951"),
    _f("lidder-valley", "Lidder Valley Hospital", "JK-ANT", "MULTI_SPECIALTY", "CHARITABLE", "Anantnag",
       33.7330, 75.1520, "192101", "KP Road, Anantnag", "1932", style="hmis",
       focus=("maternity", "trauma", "children")),
    _f("pahalgam", "Pahalgam Pilgrim Care Centre", "JK-ANT", "PRIMARY_HEALTH_CENTRE", "PUBLIC", "Pahalgam",
       34.0150, 75.3170, "192126", "Main Road, Pahalgam", "1936", focus=("pilgrim",)),
    _f("kokernag", "Kokernag Health Centre", "JK-ANT", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "Kokernag",
       33.5850, 75.3060, "192202", "Garden Road, Kokernag", "1932", style="stale"),
    _f("veshaw", "Veshaw Valley Hospital", "JK-KLG", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Kulgam",
       33.6460, 75.0200, "192231", "Main Chowk, Kulgam", "1931", focus=("maternity",)),
    _f("apple-valley", "Apple Valley Hospital", "JK-SPN", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Shopian",
       33.7180, 74.8350, "192303", "Batpora Road, Shopian", "1933", focus=("maternity",)),
    _f("pampore", "Pampore Saffron City Hospital", "JK-PLW", "MULTI_SPECIALTY", "PRIVATE", "Pampore",
       34.0180, 74.9320, "192121", "NH-44, Pampore", "1933", focus=("highway",)),
    _f("rajpora", "Rajpora Road Hospital", "JK-PLW", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Pulwama",
       33.8750, 74.9000, "192301", "Rajpora Road, Pulwama", "1933", focus=("maternity",)),
    _f("tral", "Tral Health Centre", "JK-PLW", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "Tral",
       33.9290, 75.1120, "192123", "Main Bazaar, Tral", "1933"),
    _f("jhelum-gate", "Jhelum Gate Hospital", "JK-BRM", "MULTI_SPECIALTY", "PRIVATE", "Baramulla",
       34.2000, 74.3500, "193101", "Khanpora Road, Baramulla", "1952", style="api",
       focus=("maternity", "trauma", "children")),
    _f("sopore", "Sopore Valley Hospital", "JK-BRM", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Sopore",
       34.3010, 74.4690, "193201", "Iqbal Market Road, Sopore", "1954", focus=("maternity",)),
    _f("uri", "Uri Frontier Health Centre", "JK-BRM", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "Uri",
       34.0830, 74.0340, "193123", "Main Market, Uri", "1956"),
    _f("gulmarg", "Gulmarg Snow Care Clinic", "JK-BRM", "PRIMARY_HEALTH_CENTRE", "PUBLIC", "Gulmarg",
       34.0490, 74.3810, "193403", "Club Road, Gulmarg", "1953", focus=("pilgrim",)),
    _f("lolab", "Lolab Valley Hospital", "JK-KPW", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Kupwara",
       34.5300, 74.2560, "193222", "Main Chowk, Kupwara", "1955", focus=("maternity", "trauma")),
    _f("handwara", "Handwara Health Centre", "JK-KPW", "COMMUNITY_HEALTH_CENTRE", "PUBLIC", "Handwara",
       34.4010, 74.2820, "193221", "Bus Stand Road, Handwara", "1955"),
    _f("wular", "Wular Lake Hospital", "JK-BDP", "SUB_DISTRICT_HOSPITAL", "PUBLIC", "Bandipora",
       34.4180, 74.6440, "193502", "Lake Road, Bandipora", "1957", focus=("maternity",)),
]

# Applications waiting for platform review (never shown to the public until verified).
PENDING_APPLICATIONS = [
    dict(name="Sonawari Nursing Home", district="JK-BDP", type="NURSING_HOME", ownership="PRIVATE",
         town="Sumbal", lat=34.2290, lon=74.6470, pincode="193501", street="Main Road, Sumbal", std="1957",
         applicant=("Farooq Ahmad Ganie", "Administrator"), status="PENDING"),
    dict(name="Kathua Eye & Dental Clinic", district="JK-KTH", type="CLINIC", ownership="PRIVATE",
         town="Kathua", lat=32.3790, lon=75.5250, pincode="184101", street="Shaheedi Chowk, Kathua", std="1922",
         applicant=("Neha Mahajan", "Clinic Manager"), status="UNDER_REVIEW"),
    dict(name="Gool Hill Health Post", district="JK-RMB", type="PRIMARY_HEALTH_CENTRE", ownership="PUBLIC",
         town="Gool", lat=33.2780, lon=74.9640, pincode="182144", street="Gool Market", std="1998",
         applicant=("Sajad Hussain Malik", "Medical Officer"), status="PENDING"),
]

# ---- people -------------------------------------------------------------------------------------------------------
KASHMIR_FIRST_M = ["Aamir", "Irfan", "Tariq", "Shabir", "Nazir", "Mudasir", "Faisal", "Zahid", "Bilal", "Showkat",
                   "Javaid", "Umar", "Adil", "Sajad", "Imran", "Mushtaq", "Rayees", "Owais", "Suhail", "Arif",
                   "Danish", "Yasir", "Basharat", "Mehraj", "Rouf"]
KASHMIR_FIRST_F = ["Mehvish", "Insha", "Saima", "Rubina", "Asifa", "Nida", "Rukhsana", "Shazia", "Tabassum", "Iqra",
                   "Heena", "Sana", "Uzma", "Nusrat", "Rifat", "Shaista", "Afroza", "Mehnaz", "Bisma", "Sumaira"]
KASHMIR_LAST = ["Bhat", "Dar", "Wani", "Mir", "Lone", "Shah", "Malik", "Rather", "Ganie", "Khan", "Qureshi", "Kaul",
                "Raina", "Koul", "Dhar", "Pandit", "Sofi", "Parray", "Naikoo", "Hakeem", "Bukhari", "Kirmani",
                "Shiekh", "Mattoo", "Andrabi"]
JAMMU_FIRST_M = ["Arjun", "Rohit", "Vikram", "Sanjay", "Rajesh", "Mohit", "Gaurav", "Harpreet", "Gurpreet", "Ankit",
                 "Rahul", "Sandeep", "Ajay", "Varun", "Kuldeep", "Rakesh", "Sunil", "Amit", "Naveen", "Abhishek",
                 "Mansoor", "Iqbal", "Rameshwar", "Kartik", "Deepak"]
JAMMU_FIRST_F = ["Anjali", "Neha", "Pooja", "Ritu", "Kavita", "Shalini", "Simran", "Meenakshi", "Sonia", "Priya",
                 "Ankita", "Shivani", "Rajni", "Monika", "Kiran", "Swati", "Nidhi", "Bhawna", "Parveen", "Sakshi"]
JAMMU_LAST = ["Sharma", "Gupta", "Singh", "Jamwal", "Manhas", "Slathia", "Charak", "Sambyal", "Thakur", "Khajuria",
              "Kotwal", "Bhagat", "Mahajan", "Abrol", "Sudan", "Wazir", "Choudhary", "Raina", "Dogra", "Pathania",
              "Bali", "Kohli", "Langeh", "Verma", "Malhotra"]

QUALIFICATIONS = {
    "EMERGENCY_MEDICINE": "MBBS, MD (Emergency Medicine)", "GENERAL_MEDICINE": "MBBS, MD (Medicine)",
    "CRITICAL_CARE": "MBBS, MD (Anaesthesia), IDCCM", "CARDIOLOGY": "MBBS, MD, DM (Cardiology)",
    "NEUROLOGY": "MBBS, MD, DM (Neurology)", "NEUROSURGERY": "MBBS, MS, MCh (Neurosurgery)",
    "GENERAL_SURGERY": "MBBS, MS (General Surgery)", "TRAUMA_SURGERY": "MBBS, MS (Surgery), FACS (Trauma)",
    "ORTHOPAEDICS": "MBBS, MS (Orthopaedics)", "PAEDIATRICS": "MBBS, MD (Paediatrics)",
    "NEONATOLOGY": "MBBS, MD (Paediatrics), DM (Neonatology)", "OBSTETRICS_GYNAECOLOGY": "MBBS, MS (Obstetrics & Gynaecology)",
    "PULMONOLOGY": "MBBS, MD (Pulmonary Medicine)", "NEPHROLOGY": "MBBS, MD, DM (Nephrology)",
    "GASTROENTEROLOGY": "MBBS, MD, DM (Gastroenterology)", "UROLOGY": "MBBS, MS, MCh (Urology)",
    "ONCOLOGY": "MBBS, MD, DM (Medical Oncology)", "BURNS_PLASTIC_SURGERY": "MBBS, MS, MCh (Plastic Surgery)",
    "PSYCHIATRY": "MBBS, MD (Psychiatry)", "ENT": "MBBS, MS (ENT)", "OPHTHALMOLOGY": "MBBS, MS (Ophthalmology)",
    "DERMATOLOGY": "MBBS, MD (Dermatology)", "ANAESTHESIOLOGY": "MBBS, MD (Anaesthesiology)",
    "RADIOLOGY": "MBBS, MD (Radiodiagnosis)", "PATHOLOGY": "MBBS, MD (Pathology)", "DENTISTRY": "BDS, MDS",
}
DESIGNATIONS_SENIOR = ["Professor & Head", "Senior Consultant", "Consultant", "Associate Professor"]
DESIGNATIONS_JUNIOR = ["Consultant", "Assistant Professor", "Senior Resident", "Medical Officer"]

DEPARTMENT_NAMES = {
    "EMERGENCY_MEDICINE": "Emergency & Casualty", "GENERAL_MEDICINE": "General Medicine",
    "CRITICAL_CARE": "Critical Care (ICU)", "CARDIOLOGY": "Cardiology", "NEUROLOGY": "Neurology",
    "NEUROSURGERY": "Neurosurgery", "GENERAL_SURGERY": "General Surgery", "TRAUMA_SURGERY": "Trauma Surgery",
    "ORTHOPAEDICS": "Orthopaedics", "PAEDIATRICS": "Paediatrics", "NEONATOLOGY": "Neonatology (NICU)",
    "OBSTETRICS_GYNAECOLOGY": "Obstetrics & Gynaecology", "PULMONOLOGY": "Pulmonary Medicine",
    "NEPHROLOGY": "Nephrology & Dialysis", "GASTROENTEROLOGY": "Gastroenterology", "UROLOGY": "Urology",
    "ONCOLOGY": "Oncology", "BURNS_PLASTIC_SURGERY": "Burns & Plastic Surgery", "PSYCHIATRY": "Psychiatry",
    "ENT": "ENT", "OPHTHALMOLOGY": "Ophthalmology", "DERMATOLOGY": "Dermatology",
    "ANAESTHESIOLOGY": "Anaesthesiology", "RADIOLOGY": "Radiology", "PATHOLOGY": "Pathology & Laboratory",
    "DENTISTRY": "Dental",
}

PATIENT_NOTES_ROUTINE = ["Can come in the morning", "Prefer a female doctor if possible", "Will come with my son",
                         "Need a follow-up after last month's visit", "Coming from the village by bus",
                         "Have old reports with me", None, None, None]
FAMILY_RELATIONS = ["Son", "Daughter", "Wife", "Husband", "Brother", "Sister", "Father", "Mother", "Neighbour"]

# OPD visit reasons by department specialty (None = general OPD), with the patient's sex where it matters.
VISIT_REASONS: list[tuple[str, str | None, str | None]] = [
    ("Mild fever and cough since two days", "GENERAL_MEDICINE", None),
    ("papa ko do din se bukhar hai aur khansi bhi hai", "GENERAL_MEDICINE", None),
    ("Headache and weakness, feeling tired for a week", "GENERAL_MEDICINE", None),
    ("Diabetes review with latest sugar reports", "GENERAL_MEDICINE", None),
    ("Thyroid report review", "GENERAL_MEDICINE", None),
    ("Blood pressure follow-up and medicine refill", "GENERAL_MEDICINE", None),
    ("مجھے ایک ہفتے سے کھانسی اور ہلکا بخار ہے", "GENERAL_MEDICINE", None),
    ("Follow-up after discharge last week", None, None),
    ("General check-up, feeling weak", None, None),
    ("Routine pregnancy check-up, five months, need an ultrasound", "OBSTETRICS_GYNAECOLOGY", "FEMALE"),
    ("Antenatal check-up, seventh month", "OBSTETRICS_GYNAECOLOGY", "FEMALE"),
    ("Irregular periods for three months", "OBSTETRICS_GYNAECOLOGY", "FEMALE"),
    ("Child has a rash and mild fever since yesterday", "PAEDIATRICS", None),
    ("Child vaccination due (MR second dose)", "PAEDIATRICS", None),
    ("bachhe ko do din se khansi aur zukaam hai", "PAEDIATRICS", None),
    ("Knee pain for a few weeks, worse when climbing stairs", "ORTHOPAEDICS", None),
    ("Back pain after lifting a heavy load two days ago", "ORTHOPAEDICS", None),
    ("Follow-up of wrist fracture, plaster check", "ORTHOPAEDICS", None),
    ("Ear pain and blocked ear for three days", "ENT", None),
    ("Sore throat and difficulty swallowing for a week", "ENT", None),
    ("Red eye and watering since two days", "OPHTHALMOLOGY", None),
    ("Blurred vision while reading", "OPHTHALMOLOGY", None),
    ("Itching and skin allergy on both arms for one week", "DERMATOLOGY", None),
    ("Hair fall and dandruff", "DERMATOLOGY", None),
    ("pet mein halka dard aur acidity, khana khane ke baad zyada", "GASTROENTEROLOGY", None),
    ("Review of ECG and cholesterol report", "CARDIOLOGY", None),
    ("Breathlessness on climbing stairs, follow-up", "CARDIOLOGY", None),
    ("Kidney function test review", "NEPHROLOGY", None),
    ("Hernia consultation", "GENERAL_SURGERY", None),
    ("Post-operative dressing and stitch removal", "GENERAL_SURGERY", None),
    ("Migraine follow-up", "NEUROLOGY", None),
    ("Numbness in fingers for a month", "NEUROLOGY", None),
    ("Asthma review, inhaler refill", "PULMONOLOGY", None),
    ("Burning while passing urine", "UROLOGY", None),
    ("Toothache on the left side", "DENTISTRY", None),
    ("Trouble sleeping and feeling anxious", "PSYCHIATRY", None),
    ("Follow-up after chemotherapy cycle", "ONCOLOGY", None),
]

"""Verified corrections and additions for real J&K hospital listings (versioned data, applied on every import).

Policy (see docs/ACCESS_AND_INTAKE.md, "Curating real hospitals"):

* Every value here was read on the page given as its ``source`` on ``verified_on``. Official sources first: the
  hospital's or medical college's own website, Government of J&K district websites (``<district>.nic.in`` /
  ``.gov.in``), Government Medical College sites. Wikipedia/Wikidata only to corroborate names and coordinates of
  large institutions; news only to corroborate status (open, moved, not yet open).
* NEVER guess. A field that could not be verified is left out, and the OpenStreetMap value (if any) stays, shown
  as "as mapped". Aggregators (Justdial, Practo, Bajaj Finserv Health, myupchar, ...) are never a source.
* ``osm``: the OpenStreetMap elements (``n``/``w``/``r`` + id) that are this facility. The first is the listing
  kept; any others are merged into it as duplicates. Find ids on openstreetmap.org (node/way/relation) or in
  ``map-data/jk-hospitals.geojsonseq`` (osmium's area id ``a<2*way>`` is way ``w<way>``; ``a<2*rel+1>`` is
  relation ``r<rel>``).
* ``clear``: OpenStreetMap values removed because official sources contradict them or do not confirm a value that
  looks wrong (field, reason).
* ``hide``: the facility is not listed at all (e.g. not yet open to patients), with the reason and its source.
* An entry without ``osm`` is a listing of its own (``source = CURATED``) and needs a verified ``location`` and a
  district code.

To correct or add an entry: edit this file, bump ``DATASET_VERSION``, run
``python -m prana.cli import-osm-hospitals`` and check the printed summary (entries whose OSM elements were not
found are listed).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

DATASET_VERSION = "jk-2026-11-30"
VERIFIED_ON = "2026-11-30"


@dataclass(frozen=True)
class Fact:
    value: Any
    source: str  # URL of the page the value was read from
    note: str = ""


@dataclass(frozen=True)
class Curated:
    key: str
    osm: tuple[str, ...] = ()
    name: Fact | None = None
    facility_type: Fact | None = None
    ownership: Fact | None = None  # PUBLIC | PRIVATE | TRUST
    address: Fact | None = None
    phone: Fact | None = None
    emergency_phone: Fact | None = None
    website: Fact | None = None
    location: Fact | None = None  # (lat, lon): only for entries without OSM elements
    district: str | None = None  # district code, e.g. "JK-BDG": only for entries without OSM elements
    clear: tuple[tuple[str, str], ...] = ()
    hide: Fact | None = None
    notes: str = ""
    verified_on: str = VERIFIED_ON

    FIELDS = ("name", "facility_type", "ownership", "address", "phone", "emergency_phone", "website")


# ------------------------------------------------------------------ sources (all opened on VERIFIED_ON)
JAMMU_DH = "https://jammu.nic.in/public-utility-category/hospitals/"
JAMMU_HELPLINE = "https://jammu.nic.in/helpline/"
POONCH_DH = "https://poonch.nic.in/public-utility-category/hospitals/"
SAMBA_DH = "https://samba.nic.in/public-utility-category/hospitals/"
REASI_DH = "https://reasi.nic.in/public-utility-category/hospitals/"
UDHAMPUR_DH = "https://udhampur.nic.in/public-utility-category/hospitals/"
RAMBAN_DH = "https://ramban.gov.in/public-utility-category/hospitals/"
SRINAGAR_DH = "https://srinagar.nic.in/public-utility-category/hospitals/"
ANANTNAG_DH = "https://anantnag.nic.in/public-utility-category/hospitals/"
KUPWARA_DH = "https://kupwara.nic.in/public-utility-category/hospitals/"
PULWAMA_DH = "https://pulwama.nic.in/public-utility-category/hospitals/"
SHOPIAN_DH = "https://shopian.nic.in/public-utility-category/hospitals/"
SHOPIAN_HEALTH = "https://shopian.nic.in/divisions/health/"
GANDERBAL_DH = "https://ganderbal.nic.in/public-utility-category/hospitals/"
BANDIPORA_DH = "https://bandipore.nic.in/public-utility-category/hospitals/"
BUDGAM_DH = "https://budgam.nic.in/public-utility-category/hospitals/"
SHRINE_BOARD_NARAYANA = ("https://www.maavaishnodevi.org/projects/"
                         "shri-mata-vaishno-devi-narayana-super-specialty-hospital")
NARAYANA_CONTACT = "https://www.narayanahealth.org/contact-us"
ASCOMS_CONTACT = "https://www.ascomscollege.com/ContactUs.htm"
ASCOMS_ABOUT = "https://www.ascomscollege.com/AboutUs.htm"
AIIMS_JAMMU = "https://www.aiimsjammu.edu.in/"
AIIMS_JAMMU_ADDRESS = "https://www.aiimsjammu.edu.in/address-2/"
JAMMU_CANTT_HOSPITAL = "https://jammu.cantt.gov.in/hospital/"
GMC_UDHAMPUR = "https://gmcudhampur.in/"
WIKI_GMC_UDHAMPUR = "https://en.wikipedia.org/wiki/Government_Medical_College,_Udhampur"
GMC_DODA = "https://gmcdoda.jk.gov.in/"
TRIBUNE_DODA = ("https://www.tribuneindia.com/news/archive/jammu-kashmir/"
                "govt-takes-illegal-route-to-build-doda-teaching-hospital-824334")
SKIMS = "https://www.skims.ac.in/"
SKIMS_MCH_CHARTER = "https://www.skimsmc.edu.in/index.php?option=com_content&view=article&id=2064&Itemid=683"
WIKI_SMHS = "https://en.wikipedia.org/wiki/SMHS_Hospital"
WIKI_GMC_SRINAGAR = "https://en.wikipedia.org/wiki/Government_Medical_College,_Srinagar"
GB_PANT_ORDER_NEWS = ("https://risingkashmir.com/"
                      "govt-accords-sanction-for-shifting-of-pediatric-services-of-gb-pant-to-children-hospital-bemina")
DIPR_JLNM = "https://dipr.jk.gov.in/Prnv?n=10368"
GMC_ANANTNAG_CONTACT = "https://gmcanantnag.ac.in/Abouts/Contact"
GMC_ANANTNAG_MMABM = "https://gmcanantnag.ac.in/Hospitals/MMABM"
GMC_HANDWARA = "https://www.gmchandwara.co.in/"
GMC_HANDWARA_CONTACT = "https://gmchandwara.co.in/principal.php"
AIIMS_AWANTIPORA = "https://aiimsawantipora.edu.in/"
AIIMS_AWANTIPORA_NEWS = ("https://medicaldialogues.in/amp/news/health/hospital-diagnostics/"
                         "aiims-awantipora-opd-services-likely-to-begin-before-december-ipd-from-july-2027-182842")

CURATED: tuple[Curated, ...] = (
    # ============================================================== Katra / Reasi / Udhampur
    Curated(
        key="smvd-narayana-katra",
        osm=("w895648332",),
        name=Fact("Shri Mata Vaishno Devi Narayana Superspeciality Hospital", SHRINE_BOARD_NARAYANA,
                  "OpenStreetMap spells it 'Naraina'; the Shrine Board and reasi.nic.in spell it 'Narayana'."),
        facility_type=Fact("SUPER_SPECIALTY", SHRINE_BOARD_NARAYANA,
                           "'State-of-the-Art Tertiary care Superspeciality Hospital'"),
        ownership=Fact("TRUST", SHRINE_BOARD_NARAYANA,
                       "Run with the Shri Mata Vaishno Devi Shrine Board ('in collaboration with Shri Mata Vaishno "
                       "Devi Shrine Board') by Narayana Health."),
        address=Fact("Kakryal (Village & Post), Katra Tehsil, Reasi District, Jammu & Kashmir 182320", REASI_DH),
        phone=Fact("1800 309 0309", NARAYANA_CONTACT,
                   "Narayana Health's 24/7 line ('24/7 Emergency 18003090309'), group-wide, not a Katra desk. "
                   "poonch.nic.in lists 18602080208 for this hospital; the hospital group's own site is preferred."),
        website=Fact("https://www.narayanahealth.org", REASI_DH,
                     "The hospital's own page on narayanahealth.org was not reachable on 2026-11-30; this is the "
                     "website reasi.nic.in gives."),
        notes="Location from the OpenStreetMap building outline at Kakryal, about 5 km south-east of Katra town.",
    ),
    Curated(
        key="chc-katra",
        osm=("n7669142152",),
        name=Fact("Community Health Centre (CHC) Katra", REASI_DH,
                  "OpenStreetMap and some news call it 'Sub District Hospital Katra'; the district website lists "
                  "'CHC Katra'."),
        facility_type=Fact("COMMUNITY_HEALTH_CENTRE", REASI_DH),
        ownership=Fact("PUBLIC", REASI_DH, "Run by the Block Medical Officer, Katra (Health Department)."),
        address=Fact("Counter No. 2, Katra, Tehsil Katra, District Reasi, J&K 182301", REASI_DH),
        phone=Fact("01991-232127", REASI_DH),
    ),
    Curated(
        key="dh-reasi",
        osm=("n7669142101",),
        name=Fact("District Hospital Reasi", REASI_DH),
        facility_type=Fact("DISTRICT_HOSPITAL", REASI_DH),
        ownership=Fact("PUBLIC", REASI_DH, "'Category/Type : Public'"),
        address=Fact("Aghar Ballain, Reasi", REASI_DH),
        phone=Fact("01991-245685", REASI_DH),
    ),
    Curated(
        key="gmc-udhampur",
        osm=("n8185847843",),
        name=Fact("Associated Hospital, Government Medical College Udhampur (District Hospital Udhampur)",
                  GMC_UDHAMPUR, "gmcudhampur.in: 'Associated Hospital, Government Medical College, Udhampur'; "
                                "udhampur.nic.in still lists it as 'District Hospital Udhampur'."),
        facility_type=Fact("MEDICAL_COLLEGE", GMC_UDHAMPUR),
        ownership=Fact("PUBLIC", WIKI_GMC_UDHAMPUR, "'a tertiary referral Government Medical college'"),
        address=Fact("Sailain Talab Road, Adarsh Colony, Udhampur, Jammu and Kashmir 182101", UDHAMPUR_DH),
        phone=Fact("01992-270862", UDHAMPUR_DH, "District Hospital Udhampur. GMC office: 01992-358062."),
        website=Fact("https://gmcudhampur.in/", WIKI_GMC_UDHAMPUR),
        notes="Wikipedia's coordinates for GMC Udhampur (32.91962, 75.13310) are within 30 m of this OSM point.",
    ),
    Curated(
        key="gah-banihal",
        osm=("n7669142124",),
        name=Fact("Government Accidental Hospital Banihal", RAMBAN_DH),
        ownership=Fact("PUBLIC", RAMBAN_DH),
        address=Fact("Rallu Devgol, Banihal, Jammu and Kashmir 182146", RAMBAN_DH),
    ),
    # ============================================================== Jammu / Samba
    Curated(
        key="gmc-jammu",
        osm=("w168951822",),
        name=Fact("Government Medical College Jammu", JAMMU_DH),
        facility_type=Fact("MEDICAL_COLLEGE", JAMMU_DH),
        ownership=Fact("PUBLIC", JAMMU_DH),
        address=Fact("Maheshpura Chowk, Bakshi Nagar, Jammu 180001", POONCH_DH),
        phone=Fact("0191-2584290", JAMMU_DH, "jammu.nic.in helpline also lists 'GMC Hospital | 2584290'."),
        notes="Website gmcjammu.nic.in (listed by jammu.nic.in) did not resolve on 2026-11-30, so it is not shown. "
              "Wikidata (Q30254205) coordinates match this OSM outline.",
    ),
    Curated(
        key="smgs-jammu",
        osm=("w168148618",),
        name=Fact("Sri Maharaja Gulab Singh (SMGS) Hospital", POONCH_DH),
        ownership=Fact("PUBLIC", JAMMU_DH, "'Govt. SMGS Hospital'"),
        address=Fact("Shalamar Road, Jammu 180001", POONCH_DH),
        phone=Fact("0191-2547635", JAMMU_HELPLINE,
                   "jammu.nic.in helpline 'S.M.G.S. Hospital | 2547635' (STD 0191); poonch.nic.in lists 2547639."),
    ),
    Curated(
        key="gh-gandhi-nagar-jammu",
        osm=("n6911122319",),
        name=Fact("Government Hospital Gandhi Nagar, Jammu", JAMMU_DH,
                  "OpenStreetMap calls it 'District Hospital Gandhi Nagar'; no official page does."),
        facility_type=Fact("HOSPITAL", JAMMU_DH),
        ownership=Fact("PUBLIC", JAMMU_DH),
        address=Fact("Gandhi Nagar, Jammu, Jammu and Kashmir 180004", JAMMU_DH),
        phone=Fact("0191-2430041", JAMMU_HELPLINE, "'Gandhi Nagar Hospital | 2430041' (STD 0191)"),
        notes="News (2025-26): services moved into the adjoining 200-bed MCH building after the old block was "
              "declared unsafe.",
    ),
    Curated(
        key="gh-sarwal-jammu",
        osm=("w559444502",),
        name=Fact("Government Hospital Sarwal", JAMMU_DH, "'Govt. Hospital Sarwal'"),
        ownership=Fact("PUBLIC", JAMMU_DH),
        address=Fact("Sarwal Chowk, Jammu, Jammu and Kashmir 180005", JAMMU_DH),
        phone=Fact("0191-2579402", JAMMU_HELPLINE, "'Sarwal Hospital | 2579402' (STD 0191)"),
    ),
    Curated(
        key="ascoms-jammu",
        osm=("w836287694",),
        name=Fact("Acharya Shri Chander College of Medical Sciences and Hospital (ASCOMS)", ASCOMS_ABOUT),
        facility_type=Fact("MEDICAL_COLLEGE", ASCOMS_ABOUT),
        ownership=Fact("PRIVATE", ASCOMS_ABOUT, "Set up by the Shri Chander Chinar Bada Akhara Udasin Society."),
        address=Fact("Bye Pass Road, Sidhra, Jammu 180017", ASCOMS_CONTACT),
        phone=Fact("7051537936", ASCOMS_CONTACT, "'ASCOMS PABX- 7051537936-39'"),
        emergency_phone=Fact("7051537935", ASCOMS_CONTACT, "'Emergency | 7051537935'"),
        website=Fact("https://www.ascomscollege.com", ASCOMS_ABOUT),
    ),
    Curated(
        key="aiims-jammu",
        osm=("r17282996",),
        name=Fact("All India Institute of Medical Sciences (AIIMS), Vijaypur, Jammu", AIIMS_JAMMU,
                  "'ALL INDIA INSTITUTE OF MEDICAL SCIENCES, VIJAYPUR, JAMMU'"),
        facility_type=Fact("MEDICAL_COLLEGE", AIIMS_JAMMU),
        ownership=Fact("PUBLIC", AIIMS_JAMMU, "'A Central Autonomous Body under PMSSY, MoH&FW, Government of India'"),
        address=Fact("All India Institute of Medical Sciences, Vijaypur, Jammu 181134", AIIMS_JAMMU_ADDRESS),
        website=Fact("https://www.aiimsjammu.edu.in", AIIMS_JAMMU),
        clear=(("phone", "OpenStreetMap's 0191-3510629 is not on AIIMS Jammu's official contact or address pages; "
                         "it turns up only in recruitment notices and directories, not as a patient line."),),
        notes="No patient phone number is shown on the official contact pages (checked 2026-11-30).",
    ),
    Curated(
        key="gb-pant-cantt-jammu",
        osm=("n1794812611",),
        name=Fact("G.B. Pant Cantonment General Hospital", JAMMU_CANTT_HOSPITAL,
                  "The Cantonment Board's civilian hospital (not an army hospital)."),
        ownership=Fact("PUBLIC", JAMMU_CANTT_HOSPITAL, "Established by the Jammu Cantonment Board."),
        address=Fact("National Highway 1A, near Gandhi Chowk, Satwari, Jammu Cantt", JAMMU_CANTT_HOSPITAL),
        phone=Fact("0191-2433500", JAMMU_HELPLINE, "'G.B. Pant Cantt. Hospital | 2433500' (STD 0191)"),
        website=Fact("https://jammu.cantt.gov.in/hospital/", JAMMU_CANTT_HOSPITAL),
    ),
    Curated(
        key="esic-bari-brahmana",
        osm=("n7669453352",),
        name=Fact("ESIC Model Hospital, Bari Brahmana", SAMBA_DH),
        ownership=Fact("PUBLIC", SAMBA_DH, "Employees' State Insurance Corporation."),
        address=Fact("SIDCO Complex, Lane 2, Phase 2, opposite Bari Brahmana Police Station, Bari Brahmana, "
                     "Jammu and Kashmir 181133", SAMBA_DH),
        phone=Fact("01923-230302", SAMBA_DH),
    ),
    Curated(
        key="gmc-doda-ghat-campus",
        osm=("n7668961188",),
        hide=Fact("This OpenStreetMap point is the GMC Doda college campus at Ghat, not a hospital: patients are "
                  "treated at the Associated Hospital (the former District Hospital) in Doda town.", TRIBUNE_DODA,
                  "'only the administrative block and classrooms are being constructed at Ghat, whereas, all "
                  "clinical blocks will continue to remain in the existing Doda district hospital'. GMC Doda's "
                  "site lists 'Control Room – Associated Hospital GMCD:01996-233465' (" + GMC_DODA + ")."),
    ),
    # ============================================================== Srinagar
    Curated(
        key="skims-soura",
        osm=("w293517845",),
        name=Fact("Sher-i-Kashmir Institute of Medical Sciences (SKIMS), Soura", SKIMS),
        facility_type=Fact("MEDICAL_COLLEGE", SKIMS),
        address=Fact("Soura, Srinagar, Jammu & Kashmir 190011", SKIMS),
        phone=Fact("0194-2401013", SKIMS, "'Exchange: +91 - 194 - 2401013'. Control Room: 0194-2403679."),
        website=Fact("https://www.skims.ac.in", SKIMS),
    ),
    Curated(
        key="skims-mch-bemina",
        osm=("w557619298",),
        name=Fact("SKIMS Medical College & Hospital, Bemina", SKIMS_MCH_CHARTER,
                  "Formerly JVC (Jhelum Valley College); OpenStreetMap still says 'JVC'."),
        facility_type=Fact("MEDICAL_COLLEGE", SKIMS_MCH_CHARTER),
        ownership=Fact("PUBLIC", SKIMS_MCH_CHARTER, "Citizen Charter headed 'Government of Jammu & Kashmir'."),
        address=Fact("Bemina, Srinagar 190017", SKIMS_MCH_CHARTER),
        phone=Fact("0194-2490139", SKIMS_MCH_CHARTER, "OPD registration counters / enquiries."),
        website=Fact("https://www.skimsmc.edu.in", SKIMS_MCH_CHARTER),
    ),
    Curated(
        key="smhs-srinagar",
        osm=("w1198176448",),
        name=Fact("Shri Maharaja Hari Singh (SMHS) Hospital", SRINAGAR_DH),
        facility_type=Fact("MEDICAL_COLLEGE", WIKI_SMHS, "Primary teaching hospital of GMC Srinagar."),
        ownership=Fact("PUBLIC", WIKI_SMHS, "'a multi-disciplinary government hospital'"),
        address=Fact("Karan Nagar, Srinagar 190010", WIKI_SMHS, "PIN 190010 from srinagar.nic.in."),
        phone=Fact("0194-2504801", SRINAGAR_DH,
                   "srinagar.nic.in's helpline page lists 0194-2452013 / 0194-2479063 for SMHS instead."),
        notes="GMC Srinagar's website (gmcs.edu.in, linked by srinagar.nic.in) no longer resolves and gmcs.ac.in "
              "returned HTTP 503 on 2026-11-30, so no website is shown.",
    ),
    Curated(
        key="lal-ded-srinagar",
        osm=("w679551679",),
        name=Fact("Lal Ded Hospital", SRINAGAR_DH, "Maternity hospital of GMC Srinagar ('L D hospital Srinagar')."),
        ownership=Fact("PUBLIC", WIKI_GMC_SRINAGAR, "Associated hospital of Government Medical College, Srinagar."),
        phone=Fact("0194-2313714", SRINAGAR_DH),
        notes="Address not set: Wikipedia says Hazuri Bagh, OpenStreetMap says Wazir Bagh.",
    ),
    Curated(
        key="gb-pant-sonwar",
        osm=("w1467500782",),
        name=Fact("G.B. Pant Hospital, Sonwar", GB_PANT_ORDER_NEWS,
                  "OpenStreetMap calls it 'G.B. Panth Children Hospital'. All paediatric services moved to the "
                  "Children Hospital at Bemina in 2022; 'medicine, obstetrics & gynecology and surgical services "
                  "will continue to function at GB Pant hospital' (government order as reported)."),
        facility_type=Fact("HOSPITAL", GB_PANT_ORDER_NEWS),
        ownership=Fact("PUBLIC", GB_PANT_ORDER_NEWS),
        clear=(("emergency", "OpenStreetMap's emergency=yes dates from the children's hospital; current emergency "
                             "services at Sonwar could not be confirmed."),),
    ),
    Curated(
        key="children-hospital-bemina",
        osm=("w1223869874",),
        name=Fact("Government Children Hospital, Bemina", SRINAGAR_DH, "Successor of G.B. Pant Children Hospital."),
        ownership=Fact("PUBLIC", SRINAGAR_DH),
        address=Fact("Bemina, Srinagar 190018", SRINAGAR_DH),
        phone=Fact("0194-2491908", SRINAGAR_DH),
    ),
    Curated(
        key="bone-joint-barzulla",
        # The same hospital is mapped as three points (two within 200 m, one ~900 m away in Hyderpora); all three
        # carry the Barzulla address and PIN 190005, which the official listing confirms.
        osm=("n6911285686", "n6231498958", "n7668785867"),
        name=Fact("Government Bone & Joint Hospital, Barzulla", SRINAGAR_DH),
        ownership=Fact("PUBLIC", SRINAGAR_DH),
        address=Fact("Barzulla, Srinagar 190005", WIKI_GMC_SRINAGAR, "PIN 190005 from srinagar.nic.in."),
        phone=Fact("0194-2430149", SRINAGAR_DH),
    ),
    Curated(
        key="chest-disease-srinagar",
        osm=("w1463199711",),
        name=Fact("Government Chest Disease Hospital, Dalgate", SRINAGAR_DH,
                  "srinagar.nic.in: 'Government Chest Disease Hospital Srinagar'; at Dalgate per Wikipedia."),
        ownership=Fact("PUBLIC", SRINAGAR_DH),
        address=Fact("Dalgate, Srinagar 190001", WIKI_GMC_SRINAGAR, "PIN 190001 from srinagar.nic.in."),
        phone=Fact("0194-2501785", SRINAGAR_DH),
    ),
    Curated(
        key="ssh-srinagar",
        osm=("w678698274",),
        name=Fact("Super Speciality Hospital, Shireen Bagh", SRINAGAR_DH,
                  "srinagar.nic.in: 'Super Speciality Hospital, Srinagar'; at Shireen Bagh per Wikipedia."),
        facility_type=Fact("SUPER_SPECIALTY", SRINAGAR_DH),
        ownership=Fact("PUBLIC", WIKI_GMC_SRINAGAR, "Associated hospital of Government Medical College, Srinagar."),
        phone=Fact("0194-2503247", SRINAGAR_DH),
    ),
    Curated(
        key="psychiatric-srinagar",
        osm=("w821328993",),
        name=Fact("Govt. Psychiatric Diseases Hospital (IMHANS Kashmir)", SRINAGAR_DH,
                  "srinagar.nic.in: 'GOVT. PSYCHIATRIC DISEASES HOSPITAL'; OpenStreetMap: 'Institute of Mental "
                  "Health and Neurosciences Kashmir'."),
        ownership=Fact("PUBLIC", SRINAGAR_DH),
        phone=Fact("9796527260", SRINAGAR_DH, "A mobile number, listed as the hospital's phone."),
    ),
    Curated(
        key="jlnm-rainawari",
        osm=("w682755884",),
        name=Fact("Jawahar Lal Nehru Memorial (JLNM) Hospital, Rainawari", DIPR_JLNM),
        ownership=Fact("PUBLIC", DIPR_JLNM, "Under the Directorate of Health Services Kashmir."),
    ),
    # ============================================================== Kashmir districts
    Curated(
        key="mmabm-anantnag",
        osm=("w741783563",),
        name=Fact("Mirza Mohammad Afzal Beg Memorial (MMABM) Hospital, Anantnag", GMC_ANANTNAG_MMABM,
                  "'It now serves as the Associated Hospital of Government Medical College, Anantnag.'"),
        facility_type=Fact("MEDICAL_COLLEGE", GMC_ANANTNAG_MMABM),
        ownership=Fact("PUBLIC", ANANTNAG_DH, "'Government District Hospital Anantnag'"),
        address=Fact("Sheer Pora, Anantnag, Jammu and Kashmir 192101", ANANTNAG_DH),
        phone=Fact("01932-223410", GMC_ANANTNAG_CONTACT,
                   "'MMABM - Hospital Anantnag (01932-223410)'. anantnag.nic.in lists 01932222170 under the old "
                   "name. The OpenStreetMap number 1954220800 appears in no official source."),
        website=Fact("https://www.gmcanantnag.ac.in", GMC_ANANTNAG_MMABM),
    ),
    Curated(
        key="gmc-handwara",
        osm=("n14317283001",),
        name=Fact("Associated District Hospital Handwara (GMC Handwara)", GMC_HANDWARA),
        facility_type=Fact("MEDICAL_COLLEGE", GMC_HANDWARA),
        ownership=Fact("PUBLIC", GMC_HANDWARA, "'Govt. Medical College Handwara'"),
        address=Fact("Handwara Highway, Shaheen Colony, Durashpora, Handwara, Jammu and Kashmir 193221", KUPWARA_DH),
        phone=Fact("01955-295194", GMC_HANDWARA_CONTACT, "'01955295194 (Associated Hospital)'"),
        website=Fact("https://gmchandwara.co.in", GMC_HANDWARA),
    ),
    Curated(
        key="aiims-awantipora",
        osm=("w1031637609",),
        hide=Fact("Not yet open to patients: OPD services were 'expected to commence before December' 2026 and "
                  "inpatient services in July 2027. OpenStreetMap's emergency=yes is not true yet. Re-check and "
                  "remove this hide once the OPD is open.", AIIMS_AWANTIPORA_NEWS,
                  "Official site " + AIIMS_AWANTIPORA + ": 'AIIMS Awantipora is being established under ... PMSSY'."),
    ),
    Curated(
        key="dh-pulwama",
        osm=("n7140654435",),
        name=Fact("District Hospital Pulwama", PULWAMA_DH),
        facility_type=Fact("DISTRICT_HOSPITAL", PULWAMA_DH),
        address=Fact("College/Stadium Road, Pulwama 192301", PULWAMA_DH),
        clear=(("phone", "OpenStreetMap's 1954265335 appears in no official source and pulwama.nic.in lists no "
                         "phone."),),
    ),
    Curated(
        key="dh-shopian",
        osm=("w646030914",),
        name=Fact("Government District Hospital Shopian", SHOPIAN_DH),
        facility_type=Fact("DISTRICT_HOSPITAL", SHOPIAN_DH),
        ownership=Fact("PUBLIC", SHOPIAN_DH),
        address=Fact("Main Town, Shopian 192303", SHOPIAN_DH),
        phone=Fact("01933-261845", SHOPIAN_HEALTH, "Medical Superintendent, DH Shopian (office landline)."),
    ),
    Curated(
        key="dh-ganderbal",
        osm=("w1466785628",),
        name=Fact("District Hospital Ganderbal", GANDERBAL_DH),
        facility_type=Fact("DISTRICT_HOSPITAL", GANDERBAL_DH),
        address=Fact("Dudherhama, Ganderbal 191201", GANDERBAL_DH),
    ),
    Curated(
        key="dh-bandipora",
        osm=("n13624912086",),
        name=Fact("District Hospital Bandipora", BANDIPORA_DH,
                  "The new building at Nusso (OpenStreetMap: 'New District Hospital Bandipora'); its official "
                  "plus code CJ6R+M94 decodes to within 20 m of this point."),
        facility_type=Fact("DISTRICT_HOSPITAL", BANDIPORA_DH),
        address=Fact("Nebripora, Nusso, Bandipora, Jammu and Kashmir 193502", BANDIPORA_DH),
    ),
    Curated(
        key="dh-budgam",
        name=Fact("Aga Syed Yousuf Memorial Hospital (District Hospital Budgam)", BUDGAM_DH),
        facility_type=Fact("DISTRICT_HOSPITAL", BUDGAM_DH),
        ownership=Fact("PUBLIC", BUDGAM_DH, "Listed as 'District Hospital Budgam'."),
        address=Fact("Budgam 191111", BUDGAM_DH),
        location=Fact((34.0291144, 74.7196416), BUDGAM_DH, "The 'Directions' map pin on the official listing."),
        district="JK-BDG",
        notes="Not in OpenStreetMap under this name. Phone '255238' is printed without an STD code, so not shown.",
    ),
    # ============================================================== not facilities
    Curated(
        key="osm-land-label-srinagar",
        osm=("w1097353286",),
        hide=Fact("Named 'government land semi public' in OpenStreetMap: a land-use label, not a hospital. No "
                  "facility at this site was found in any official listing.", SRINAGAR_DH),
    ),
)


def by_key() -> dict[str, Curated]:
    return {c.key: c for c in CURATED}

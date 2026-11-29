"""What a hospital publishes to the public, and the platform minimum it cannot switch off.

Always public for a verified hospital (platform policy, so patients can act in an emergency): name, type, address,
location, emergency and main phone, 24x7 status, services and their status, and for every tracked resource its
STATUS with the last-updated time and source. Everything below is the hospital's choice.

Enforced on the server wherever public data leaves the system: the public availability endpoint, discovery results,
the public doctor roster and the public profile. Staff of the hospital always see everything.
"""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

COUNT_FIELDS = ("total_capacity", "operational_capacity", "available", "occupied", "reserved", "out_of_service")


class Publication(BaseModel):
    model_config = ConfigDict(extra="forbid")
    # "counts": e.g. "4 ICU beds available"; "status_only": "Available" / "Full" without numbers.
    availability_detail: Literal["counts", "status_only"] = "counts"
    show_equipment: bool = True
    # "names": doctor names, specialty, qualification; "specialties_only": which specialties are on duty, no names.
    roster: Literal["names", "specialties_only", "hidden"] = "names"
    show_email: bool = True
    show_website: bool = True


ALWAYS_PUBLIC = ("name", "type", "address", "location", "emergency and main phone", "24x7 status",
                 "services and their status", "status and last-updated time of every tracked resource")


def effective(raw: dict[str, Any] | None) -> Publication:
    try:
        return Publication(**(raw or {}))
    except ValueError:
        return Publication()  # never fail a public page because of a bad stored value


def filter_resources(items: list[dict[str, Any]], pub: Publication) -> list[dict[str, Any]]:
    out = []
    for item in items:
        if not pub.show_equipment and item.get("category") == "EQUIPMENT":
            continue
        if pub.availability_detail == "status_only":
            item = {**item, **{k: None for k in COUNT_FIELDS if k in item}, "counts_hidden": True}
        out.append(item)
    return out


def filter_roster(items: list[dict[str, Any]], pub: Publication) -> list[dict[str, Any]]:
    if pub.roster == "hidden":
        return []
    if pub.roster == "specialties_only":
        return [{"id": None, "full_name": None, "specialty_code": i["specialty_code"], "qualification": None,
                 "verification_status": i.get("verification_status"), "department_id": None, "designation": None,
                 "availability": i["availability"]} for i in items]
    return items


def filter_profile(item: dict[str, Any], pub: Publication) -> dict[str, Any]:
    if not pub.show_email:
        item["email"] = None
    if not pub.show_website:
        item["website"] = None
    return item

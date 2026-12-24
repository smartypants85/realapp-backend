# Provider search API backed by Firestore, deployed as a Cloud Function.
# Local run (from functions/): uvicorn main:app --reload
# Deploy: firebase deploy --only functions

import math
import os
from functools import lru_cache
from typing import List, Optional

import firebase_admin
from a2wsgi import ASGIMiddleware
from fastapi import FastAPI, HTTPException, Query
from firebase_admin import credentials, firestore
from firebase_functions import https_fn
from firebase_functions.options import set_global_options
from google.auth.exceptions import DefaultCredentialsError
from google.cloud.firestore_v1.base_query import FieldFilter
from pydantic import BaseModel

# Caps running containers per function to limit cost during traffic spikes.
set_global_options(max_instances=10)

KEY_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "serviceAccountKey.json")


@lru_cache(maxsize=1)
def get_db():
    """Connect on first use, so the module can be imported without credentials."""
    if not firebase_admin._apps:
        if os.path.exists(KEY_FILE) and os.path.getsize(KEY_FILE) > 0:
            firebase_admin.initialize_app(credentials.Certificate(KEY_FILE))
        else:
            # On Cloud Functions the runtime supplies credentials.
            firebase_admin.initialize_app()
    return firestore.client()


app = FastAPI()

# --- Utilities ---
def haversine_distance(lat1, lon1, lat2, lon2):
    # return distance in kilometers
    R = 6371.0
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi/2)**2 + math.cos(phi1)*math.cos(phi2)*math.sin(dlambda/2)**2
    return 2 * R * math.atan2(math.sqrt(a), math.sqrt(1-a))

# synonyms / normalization
TYPE_SYNONYMS = {
    "obgyn": ["obgyn", "ob/gyn", "ob gyn", "gynecologist", "obstetrician", "obstetrician/gynecologist"],
    "dentist": ["dentist", "dental", "dental clinic"],
    "therapist": ["therapist", "counselor", "psychologist", "psychotherapist"],
    "cardiologist": ["heart specialist", "heart doctor", "heart surgeon", "cardiologist"],
    "neurologist": ["brain doctor", "brain specialist", "brain surgeon", "neurologist"],
    # add as needed
}
# create reverse map
NORMALIZE_TYPE_MAP = {}
for canonical, variants in TYPE_SYNONYMS.items():
    for v in variants:
        NORMALIZE_TYPE_MAP[v.lower()] = canonical

def normalize_type(input_str: Optional[str]):
    """Return the canonical type for a known synonym, else None."""
    if not input_str:
        return None
    s = input_str.strip().lower()
    if s in NORMALIZE_TYPE_MAP:
        return NORMALIZE_TYPE_MAP[s]
    for k in NORMALIZE_TYPE_MAP:
        if k in s:
            return NORMALIZE_TYPE_MAP[k]
    return None

def description_text(value) -> str:
    """Descriptions are either plain text or a {language: text} map."""
    if isinstance(value, dict):
        return " ".join(str(v) for v in value.values())
    return str(value or "")

# --- Models ---
class ProviderOut(BaseModel):
    id: str
    name: str
    type: str
    address: Optional[str]
    languages: List[str] = []
    acceptsInsurance: List[str] = []
    acceptsNoInsurance: Optional[bool] = False
    servesSpecialNeeds: Optional[bool] = False
    rating: Optional[float] = None
    location: Optional[dict] = None
    distance_km: Optional[float] = None

# --- Search Endpoint ---
@app.get("/search", response_model=dict)
def search_providers(
    query: Optional[str] = Query(None),
    type: Optional[str] = Query(None),
    language: Optional[str] = Query(None),
    insurance: Optional[str] = Query(None),
    lat: Optional[float] = Query(None),
    lng: Optional[float] = Query(None),
    radius: float = Query(50.0),  # km
    page: int = Query(1, ge=1),
    limit: int = Query(20, ge=1, le=100)
):
    # Normalize type
    query_type = normalize_type(query)
    normalized_type = (normalize_type(type) or type.strip().lower()) if type else query_type
    # A query that names a specialty ("heart doctor") is handled by the type filter;
    # anything else ("Smith") is matched against the provider's text below.
    text_query = query.strip().lower() if query and not (query_type and query_type == normalized_type) else None
    # Start a base query - narrow it to avoid scanning whole DB
    try:
        coll = get_db().collection("providers")
    except DefaultCredentialsError:
        raise HTTPException(status_code=503, detail="Firestore credentials are not configured")

    # Build Firestore query: prefer indexed filters first
    q = coll
    if normalized_type:
        q = q.where(filter=FieldFilter("type", "==", normalized_type))
    if language:
        q = q.where(filter=FieldFilter("languages", "array_contains", language))
    # Firestore allows one array_contains per query, so with a language filter
    # present the insurance filter runs in the loop below instead.
    wants_plan = bool(insurance) and insurance.lower() != "none"
    if wants_plan and not language:
        q = q.where(filter=FieldFilter("acceptsInsurance", "array_contains", insurance))
    if insurance and insurance.lower() == "none":
        q = q.where(filter=FieldFilter("acceptsNoInsurance", "==", True))
    # You could add additional simple filters here

    docs = q.stream()
    providers = []
    for doc in docs:
        data = doc.to_dict()
        if wants_plan and language and insurance not in (data.get("acceptsInsurance") or []):
            continue
        # optional full text check: if user query present, check against name/type/description
        if text_query:
            haystack = " ".join([
                str(data.get("name") or ""),
                str(data.get("type") or ""),
                description_text(data.get("description")),
            ]).lower()
            if text_query not in haystack:
                continue
        # distance filter
        location = data.get("location")
        dist_km = None
        if lat is not None and lng is not None and location and "lat" in location and "lng" in location:
            dist_km = haversine_distance(lat, lng, location["lat"], location["lng"])
            if radius is not None and dist_km > radius:
                continue
        providers.append({
            **data,
            "id": doc.id,
            "distance_km": dist_km
        })

    # sort by distance if provided, else by rating
    if lat is not None and lng is not None:
        providers.sort(key=lambda x: (x["distance_km"] if x["distance_km"] is not None else 9999))
    else:
        providers.sort(key=lambda x: (-(x.get("rating") or 0)))

    # pagination
    total = len(providers)
    start = (page - 1) * limit
    end = start + limit
    page_items = providers[start:end]

    # convert to ProviderOut models
    result_items = []
    for p in page_items:
        result_items.append(ProviderOut(**{
            "id": p["id"],
            "name": p.get("name") or "",
            "type": p.get("type") or "",
            "address": p.get("address"),
            "languages": p.get("languages") or [],
            "acceptsInsurance": p.get("acceptsInsurance") or [],
            "acceptsNoInsurance": p.get("acceptsNoInsurance", False),
            "servesSpecialNeeds": p.get("servesSpecialNeeds", False),
            "rating": p.get("rating"),
            "location": p.get("location"),
            "distance_km": p.get("distance_km")
        }).model_dump())
    return {"total": total, "page": page, "limit": limit, "providers": result_items}


# --- Cloud Function entry point ---
wsgi_app = ASGIMiddleware(app)


@https_fn.on_request()
def api(req: https_fn.Request) -> https_fn.Response:
    return https_fn.Response.from_app(wsgi_app, req.environ)

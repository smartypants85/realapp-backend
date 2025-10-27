# Welcome to Cloud Functions for Firebase for Python!
# To get started, simply uncomment the below code or create your own.
# Deploy with `firebase deploy`

from firebase_functions import https_fn
from firebase_functions.options import set_global_options
from firebase_admin import initialize_app

# For cost control, you can set the maximum number of containers that can be
# running at the same time. This helps mitigate the impact of unexpected
# traffic spikes by instead downgrading performance. This limit is a per-function
# limit. You can override the limit for each function using the max_instances
# parameter in the decorator, e.g. @https_fn.on_request(max_instances=5).
set_global_options(max_instances=10)

# initialize_app()
#
#
# @https_fn.on_request()
# def on_request_example(req: https_fn.Request) -> https_fn.Response:
#     return https_fn.Response("Hello world!")
# main.py

from fastapi import FastAPI, Query, HTTPException
from pydantic import BaseModel
from typing import Optional, List
from firebase_admin import credentials, firestore, initialize_app
import math
import os

# Initialize Firebase Admin
cred = credentials.Certificate("serviceAccountKey.json")
initialize_app(cred)
db = firestore.client()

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
    "cardiologist": ["heart specialist", "heart doctor", "heart surgeon", "cardiologist"]
    "neurologist": ["brain doctor", "brain specialist", "brain surgeon", "neurologist"]
    # add as needed
}
# create reverse map
NORMALIZE_TYPE_MAP = {}
for canonical, variants in TYPE_SYNONYMS.items():
    for v in variants:
        NORMALIZE_TYPE_MAP[v.lower()] = canonical

def normalize_type(input_str: Optional[str]):
    if not input_str:
        return None
    s = input_str.strip().lower()
    # direct match
    if s in NORMALIZE_TYPE_MAP:
        return NORMALIZE_TYPE_MAP[s]
    # partial match
    for k in NORMALIZE_TYPE_MAP:
        if k in s:
            return NORMALIZE_TYPE_MAP[k]
    return s  # fallback to whatever they typed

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
    normalized_type = normalize_type(type or query)
    # Start a base query - narrow it to avoid scanning whole DB
    coll = db.collection("providers")

    # Build Firestore query: prefer indexed filters first
    q = coll
    if normalized_type:
        q = q.where("type", "==", normalized_type)
    if language:
        q = q.where("languages", "array_contains", language)
    if insurance and insurance.lower() != "none":
        q = q.where("acceptsInsurance", "array_contains", insurance)
    if insurance and insurance.lower() == "none":
        q = q.where("acceptsNoInsurance", "==", True)
    # You could add additional simple filters here

    docs = q.stream()
    providers = []
    for doc in docs:
        data = doc.to_dict()
        # optional full text check: if user query present, check against name/type/description
        if query:
            qlow = query.lower()
            name_ok = qlow in (data.get("name","").lower())
            type_ok = qlow in (data.get("type","").lower())
            desc_ok = any(qlow in (data.get("description",{}).get("en","").lower()))
            if not (name_ok or type_ok or desc_ok):
                continue
        # distance filter
        location = data.get("location")
        dist_km = None
        if lat is not None and lng is not None and location and "lat" in location and "lng" in location:
            dist_km = haversine_distance(lat, lng, location["lat"], location["lng"])
            if radius is not None and dist_km > radius:
                continue
        providers.append({
            "id": doc.id,
            **data,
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
            "name": p.get("name"),
            "type": p.get("type"),
            "address": p.get("address"),
            "languages": p.get("languages", []),
            "acceptsInsurance": p.get("acceptsInsurance", []),
            "acceptsNoInsurance": p.get("acceptsNoInsurance", False),
            "servesSpecialNeeds": p.get("servesSpecialNeeds", False),
            "rating": p.get("rating"),
            "location": p.get("location"),
            "distance_km": p.get("distance_km")
        }).dict())
    return {"total": total, "page": page, "limit": limit, "providers": result_items}

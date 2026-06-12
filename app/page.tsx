"use client";

import { useEffect } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  Bell,
  Heart,
  List,
  MessageCircle,
  Navigation,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import { initApp } from "./map-logic";

export default function Home() {
  useEffect(() => {
    initApp(maplibregl);
    // no cleanup: initApp guards against re-entry (window.__fwInit); the map
    // owns the page for the app's whole lifetime, matching the legacy build
  }, []);

  return (
    <>
      <div id="map"></div>

      <div className="topbar">
        <div className="searchbox">
          <Search size={16} className="lic" />
          <input id="searchInput" type="text" placeholder="Search city or area (e.g. Cebu, Makati)" autoComplete="off" />
          <div className="results" id="searchResults"></div>
        </div>
        <div className="filters" id="fuelFilters"></div>
        <div className="weekbadge" id="weekBadge">DOE week —</div>
        <div className="advbanner" id="advBanner" style={{ display: "none" }}></div>
      </div>

      <button className="research" id="researchBtn"><RotateCw size={14} className="lic" /> Search this area</button>
      <button className="listbtn" id="listBtn"><List size={16} className="lic" /> List view</button>

      <div className="listpanel" id="listPanel">
        <div className="lhead">
          <span className="ttl" id="lTitle">Stations in view</span>
          <span className="cnt" id="lCount"></span>
          <button className="close" id="lFavToggle" style={{ width: "auto", padding: "0 12px" }}>
            <Heart size={13} className="lic" /> Favorites
          </button>
          <button className="close" id="lClose"><X size={14} className="lic" /></button>
        </div>
        <div className="rows" id="lRows"></div>
      </div>
      <div className="toast" id="toast"></div>

      <div className="sheet" id="sheet">
        <div className="row1">
          <div style={{ display: "flex", gap: 12, alignItems: "center", minWidth: 0 }}>
            <div className="logo" id="shLogo">P</div>
            <div style={{ minWidth: 0 }}>
              <div className="nm" id="shName">—</div>
              <div className="sub" id="shSub">—</div>
              <a className="pagelink" id="shPage" style={{ display: "none" }}></a>
            </div>
          </div>
          <div className="bigprice">
            <div className="lbl" id="shFuel">Diesel</div>
            <div className="val" id="shPrice">—</div>
            <div className="rng" id="shRange"></div>
            <div className="repline" id="shReported"></div>
          </div>
        </div>
        <div className="rform" id="rform">
          <input id="rprice" type="number" step="0.01" min="30" max="250" placeholder="Pump price (₱/L)" />
          <button className="submit" id="rsubmit">Submit</button>
          <button className="cancel" id="rcancel"><X size={14} className="lic" /></button>
        </div>
        <div className="actions">
          <button className="act" id="favBtn"><span className="ic" id="favIc"><Heart size={21} /></span><span id="favLbl">Save</span></button>
          <button className="act" id="alertBtn"><span className="ic"><Bell size={21} /></span><span id="alertLbl">Alert</span></button>
          <button className="act" id="reportBtn"><span className="ic"><MessageCircle size={21} /></span>Report</button>
          <a className="go" id="goBtn" target="_blank" rel="noopener"><Navigation size={16} className="lic" /> Go</a>
        </div>
        <div className="rform" id="aform">
          <input id="aprice" type="number" step="0.01" min="30" max="250" placeholder="Notify at or below (₱/L)" />
          <button className="submit" id="asubmit">Set</button>
          <button className="cancel" id="aremove" style={{ display: "none" }}>Remove</button>
          <button className="cancel" id="acancel"><X size={14} className="lic" /></button>
        </div>
        <div className="note" id="shNote"></div>
      </div>

    </>
  );
}

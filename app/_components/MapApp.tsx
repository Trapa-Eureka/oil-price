"use client";

import { useEffect } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  Bell,
  Calculator,
  Camera,
  ChevronDown,
  MapPin,
  Heart,
  List,
  MessageCircle,
  Navigation,
  RotateCw,
  Route,
  Search,
  Share2,
  X,
} from "lucide-react";
import { initApp } from "../map-logic";

export default function MapApp() {
  useEffect(() => {
    initApp(maplibregl);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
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
        <div className="brandpop" id="brandPop"></div>
        <div className="weekbadge" id="weekBadge">DOE week —</div>
        <div className="advbanner" id="advBanner" style={{ display: "none" }}></div>
      </div>

      <button className="research" id="researchBtn"><RotateCw size={14} className="lic" /> Search this area</button>
      <div className="bottombar">
        <button className="listbtn" id="routeBtn"><Route size={16} className="lic" /> Route</button>
        <button className="listbtn" id="listBtn"><List size={16} className="lic" /> List view</button>
      </div>

      <div className="routepanel" id="routePanel" style={{ display: "none" }}>
        <div className="rp-row">
          <input id="routeTo" type="text" placeholder="Destination (e.g. Iloilo Airport)" autoComplete="off" />
          <button className="cancel" id="routePick" title="Pick destination on the map"><MapPin size={16} className="lic" /></button>
          <button className="submit" id="routeGo">Go</button>
          <a className="submit navbtn" id="routeNav" target="_blank" rel="noopener"
             style={{ display: "none" }}><Navigation size={14} className="lic" /> Navigate</a>
          <button className="cancel" id="routeClose"><X size={14} className="lic" /></button>
        </div>
        <div id="routeResults" style={{ display: "none" }}></div>
      </div>

      <div className="listpanel" id="listPanel">
        <div className="lhead">
          <span className="ttl" id="lTitle">Stations in view</span>
          <span className="cnt" id="lCount"></span>
          <div className="lsort-wrap" id="lSortWrap">
            <button id="lSortBtn" className="lsort">
              <span id="lSortLabel">Cheapest</span>
              <ChevronDown size={11} />
            </button>
            <div className="lsort-menu" id="lSortMenu">
              <div className="lsort-item active" data-val="price-asc">Cheapest</div>
              <div className="lsort-item" data-val="price-desc">Priciest</div>
              <div className="lsort-item" data-val="dist-asc">Nearest</div>
              <div className="lsort-item" data-val="dist-desc">Farthest</div>
            </div>
          </div>
          <button className="close" id="lAreaAlertBtn" style={{ display: "none", width: "auto", padding: "0 10px" }} title="Alert for this area">
            <Bell size={13} className="lic" />
          </button>
          <button className="close" id="lFavToggle" style={{ width: "auto", padding: "0 12px" }}>
            <Heart size={13} className="lic" /> Favorites
          </button>
          <button className="close" id="lClose"><X size={14} className="lic" /></button>
        </div>
        <div className="rform" id="lAreaAlertForm" style={{ margin: "0 20px 10px", display: "none" }}>
          <input id="lAreaPrice" type="number" step="0.01" min="30" max="250" placeholder="Area avg at or below (₱/L)" />
          <button className="submit" id="lAreaSubmit">Set</button>
          <button className="cancel" id="lAreaRemove" style={{ display: "none" }}>Remove</button>
          <button className="cancel" id="lAreaCancel"><X size={14} className="lic" /></button>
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
              <div className="hours" id="shHours" style={{ display: "none" }}></div>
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
        <div className="actions">
          <button className="act" id="favBtn"><span className="ic" id="favIc"><Heart size={21} /></span><span id="favLbl">Save</span></button>
          <button className="act" id="alertBtn"><span className="ic"><Bell size={21} /></span><span id="alertLbl">Alert</span></button>
          <button className="act" id="reportBtn"><span className="ic"><MessageCircle size={21} /></span>Report</button>
          <button className="act" id="costBtn"><span className="ic"><Calculator size={21} /></span>Cost</button>
          <button className="act" id="shareBtn"><span className="ic"><Share2 size={21} /></span>Share</button>
          <a className="go" id="goBtn" target="_blank" rel="noopener"><Navigation size={16} className="lic" /> <span id="goLbl">Go</span></a>
        </div>
        <div className="rform" id="rform">
          <input id="rprice" type="number" step="0.01" min="30" max="250" placeholder="Pump price (₱/L)" />
          <button className="cancel" id="rphotoBtn" title="Attach a photo of the price board"><Camera size={16} className="lic" /></button>
          <input id="rphoto" type="file" accept="image/*" capture="environment" style={{ display: "none" }} />
          <button className="submit" id="rsubmit">Submit</button>
          <button className="cancel" id="rcancel"><X size={14} className="lic" /></button>
        </div>
        <div className="rform cform" id="cform">
          <input id="cEff" type="number" step="0.1" min="1" max="60" placeholder="km/L" />
          <input id="cDist" type="number" step="1" min="1" max="3000" placeholder="km" />
          <div className="cresult" id="cResult">—</div>
          <button className="cancel" id="cClose"><X size={14} className="lic" /></button>
        </div>
        <div className="rform" id="aform">
          <input id="aprice" type="number" step="0.01" min="30" max="250" placeholder="Notify at or below (₱/L)" />
          <button className="submit" id="asubmit">Set</button>
          <button className="cancel" id="aremove" style={{ display: "none" }}>Remove</button>
          <button className="cancel" id="acancel"><X size={14} className="lic" /></button>
        </div>
        <div className="sparkline" id="shSparkline" style={{ display: "none" }}></div>
        <div className="note" id="shNote"></div>
      </div>
    </>
  );
}

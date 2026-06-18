"use client";

import { useEffect } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  Bell,
  Calculator,
  Camera,
  ChevronDown,
  Fuel,
  MapPin,
  Heart,
  List,
  MessageCircle,
  Navigation,
  RotateCw,
  Route,
  Search,
  Share2,
  User,
  X,
} from "lucide-react";
import { initApp } from "../map-logic";
import { initFuelAuth } from "../fuel-log";

export default function MapApp() {
  useEffect(() => {
    initApp(maplibregl);
    initFuelAuth();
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
        <div className="covbanner" id="coverageBanner" style={{ display: "none" }}></div>
      </div>

      <button className="research" id="researchBtn"><RotateCw size={14} className="lic" /> Search this area</button>
      <div className="bottombar">
        <button className="listbtn" id="routeBtn"><Route size={16} className="lic" /> Route</button>
        <button className="listbtn" id="listBtn"><List size={16} className="lic" /> List view</button>
        <button className="listbtn" id="myBtn" style={{ display: "none" }}><User size={16} className="lic" /> My</button>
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
        <div className="rp-suggest" id="routeSuggest" style={{ display: "none" }}></div>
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
          <button className="act" id="logBtn"><span className="ic"><Fuel size={21} /></span>Log</button>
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

      {/* ── Auth Modal ─────────────────────────────── */}
      <div className="fuel-overlay" id="authModal" style={{ display: "none" }}>
        <div className="fuel-card">
          <div className="fuel-head">
            <span>Account</span>
            <button className="fuel-x" id="authClose"><X size={18} /></button>
          </div>
          <div className="auth-tabs">
            <button className="auth-tab active" id="authTab-signup">Sign up</button>
            <button className="auth-tab" id="authTab-signin">Sign in</button>
          </div>
          <div id="authErr" className="fuel-err"></div>

          {/* Signup form — wrapped in <form> so the browser password manager
              works and Chrome's "field not in a form" warning is gone. Buttons
              are type="button" and onSubmit is prevented, so the existing
              onclick/Enter-key handlers in fuel-log.js still drive submission. */}
          <form id="authSignup" onSubmit={(e) => e.preventDefault()} style={{ display: "flex", flexDirection: "column", gap: 17 }}>
            <input id="suName" type="text" placeholder="Full name" className="fuel-input" autoComplete="name" />
            <input id="suEmail" type="email" placeholder="Email address" className="fuel-input" autoComplete="email" />
            <div className="pw-wrap">
              <input id="suPassword" type="password" placeholder="Password" className="fuel-input" autoComplete="new-password" />
              <div className="pw-hint" style={{ fontSize: 13, color: "#707070" }}>Uppercase, lowercase, numbers &amp; special characters<br />(min 8 chars)</div>
              <div className="pw-strength" id="pwStrength" style={{ display: "none" }}>
                <div className="pw-bar"><div className="pw-fill" id="pwFill"></div></div>
                <span className="pw-label" id="pwLabel"></span>
              </div>
            </div>
            <input id="suConfirm" type="password" placeholder="Confirm password" className="fuel-input" autoComplete="new-password" />
            <button type="button" className="fuel-btn" id="suSubmit">Create account</button>
          </form>

          {/* OTP verify step */}
          <form id="authVerify" onSubmit={(e) => e.preventDefault()} style={{ display: "none", flexDirection: "column", gap: 17 }}>
            <p className="fuel-hint">A 6-digit code was sent to <b id="verifyEmail"></b></p>
            <input id="otpCode" type="number" placeholder="6-digit code" className="fuel-input" maxLength={6} />
            <button type="button" className="fuel-btn" id="otpSubmit">Verify</button>
          </form>

          {/* Signin form */}
          <form id="authSignin" onSubmit={(e) => e.preventDefault()} style={{ display: "none", flexDirection: "column", gap: 17 }}>
            <input id="siEmail" type="email" placeholder="Email address" className="fuel-input" autoComplete="email" />
            <input id="siPassword" type="password" placeholder="Password" className="fuel-input" autoComplete="current-password" />
            <button type="button" className="fuel-btn" id="siSubmit">Sign in</button>
          </form>
        </div>
      </div>

      {/* ── Fuel Log Modal ─────────────────────────── */}
      <div className="fuel-overlay" id="logModal" style={{ display: "none" }}>
        <div className="fuel-card">
          <div className="fuel-head">
            <span>Fuel Log</span>
            <button className="fuel-x" id="logClose"><X size={18} /></button>
          </div>
          <div className="fuel-station-nm" id="logStLabel"></div>
          {/* hidden station metadata */}
          <input type="hidden" id="logStId" />
          <input type="hidden" id="logStBrand" />
          <input type="hidden" id="logStCity" />
          <input type="hidden" id="logStLat" />
          <input type="hidden" id="logStLon" />
          <input type="hidden" id="logFuelKey" />
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <input id="logDate" type="date" className="fuel-input" />
            <input id="logPrice" type="number" step="0.01" min="30" max="250" placeholder="Price per liter (₱/L)" className="fuel-input" />
            <input id="logLiters" type="number" step="0.01" min="0.1" max="500" placeholder="Liters filled (optional)" className="fuel-input" />
            <input id="logOdo" type="number" step="1" min="0" max="9999999" placeholder="Odometer reading km (optional)" className="fuel-input" />
          </div>
          <div id="logErr" className="fuel-err"></div>
          <div className="fuel-row">
            <button className="fuel-btn" id="logOk">Ok</button>
            <button className="fuel-btn fuel-btn-cancel" id="logCancel">Cancel</button>
          </div>
        </div>
      </div>

      {/* ── My Panel ──────────────────────────────── */}
      <div className="listpanel" id="myPanel">
        <div className="lhead">
          <span className="ttl">My Fuel Log</span>
          <div className="my-user-info">
            <div id="myName"></div>
            <div id="myEmail"></div>
          </div>
          <button className="close" id="myLogout" style={{ whiteSpace: "nowrap", width: "auto", padding: "0 12px" }}>Logout</button>
        </div>
        <div className="rows" id="myContent"></div>
      </div>
    </>
  );
}

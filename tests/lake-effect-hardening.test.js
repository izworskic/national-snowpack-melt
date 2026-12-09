"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const M=require("../lib/lake-effect");
const NOW=Date.parse("2026-12-14T12:00:00Z");
const region=M.allowed["mi-marquette"];
const hour=(n,wind="NW",forecast="Mostly Clear")=>({
 startTime:new Date(NOW+n*3600000).toISOString(),windDirection:wind,
 temperature:22,windSpeed:"15 mph",shortForecast:forecast,
 probabilityOfPrecipitation:{value:forecast.includes("Snow")?80:5}
});
const verdict=(periods,updated=NOW)=>M.assess({region,hours:M.hourRows(periods,region.windSector,NOW),alerts:[],
 lakeTemp:{status:"available"},forecastUpdated:new Date(updated).toISOString(),now:NOW});
test("duplicate NWS valid times do not manufacture a covered storm window",()=>{
 const periods=Array.from({length:24},()=>hour(0,"NW","Snow Showers"));
 const rows=M.hourRows(periods,region.windSector,NOW);
 assert.equal(rows.length,1);
 const v=verdict(periods);
 assert.equal(v.level,"insufficient");
 assert.equal(v.first_12h.valid_hours,1);
 assert.equal(v.first_12h.overlap_hours,1);
 assert.equal(v.data_ok,false);
});
test("missing first-12h rows cannot borrow wind metadata from later hours",()=>{
 const periods=[...Array.from({length:6},(_,i)=>hour(i)),
  ...Array.from({length:12},(_,i)=>hour(i+12,"NW","Snow Showers"))];
 const v=verdict(periods);
 assert.equal(v.first_12h.valid_hours,6);
 assert.equal(v.first_12h.wind_known_hours,6);
 assert.equal(v.first_12h.wind_unknown_hours,0);
 assert.equal(v.first_12h.overlap_hours,0);
 assert.equal(v.data_ok,true);
 assert.equal(v.timing_window,"12–24 hours");
});
test("two favorable storm rows in a nearly empty 48–72h window are not a verified event",()=>{
 const periods=[...Array.from({length:12},(_,i)=>hour(i)),hour(50,"NW","Snow Showers"),hour(55,"NW","Snow Showers")];
 const v=verdict(periods);
 assert.equal(v.data_ok,true);
 assert.equal(v.windows[3].valid_hours,2);
 assert.equal(v.windows[3].overlap_hours,2);
 assert.notEqual(v.level,"favored");
 assert.notEqual(v.timing_window,"48–72 hours");
 assert.equal(v.official_snow_forecast,true);
});
test("stale NWS issuance does not leak unverified snowfall impacts",()=>{
 const periods=Array.from({length:12},(_,i)=>hour(i,"NW","Snow Showers"));
 const v=verdict(periods,NOW-14*3600000);
 assert.equal(v.level,"insufficient");
 assert.equal(v.data_ok,false);
 assert.match(v.impact,/stale or incomplete/);
});
test("storm shifts from aligned flow to off-lake flow without inventing a band",()=>{
 const periods=[...Array.from({length:12},(_,i)=>hour(i,"NW")),
  ...Array.from({length:12},(_,i)=>hour(12+i,"E","Snow Showers"))];
 const v=verdict(periods);
 assert.equal(v.official_snow_forecast,true);
 assert.equal(v.windows[1].snow_hours,12);
 assert.equal(v.windows[1].overlap_hours,0);
 assert.equal(v.level,"forecast-snow");
 assert.notEqual(v.confidence,"high");
});

test("standalone blowing snow is a visibility hazard, not modeled fresh snowfall",()=>{
 const periods=Array.from({length:12},(_,i)=>hour(i,"NW",i%2?"Patchy Blowing Snow":"Areas Of Blowing Snow"));
 const v=verdict(periods);
 assert.equal(v.official_snow_forecast,false);
 assert.equal(v.level,"wind-only");
 assert.equal(v.first_12h.overlap_hours,0);
 const mixed=M.hourRows([hour(0,"NW","Snow Showers and Patchy Blowing Snow")],region.windSector,NOW);
 assert.equal(mixed[0].forecast_snow,true);
});
test("documented November 2025 Buffalo-area SW to WNW shift changes favored exposure",()=>{
 // NWS Buffalo documented a SW-flow to WNW-flow shift Nov 26–29, 2025.
 // The hourly inputs below are a synthetic archetype, NOT recovered 2025 NWS forecasts.
 // Source: https://www.weather.gov/media/buf/2025_2026_WinterSummary.pdf
 const periods=[...Array.from({length:12},(_,i)=>hour(i,"SW","Snow Showers")),
  ...Array.from({length:12},(_,i)=>hour(i+12,"WNW","Snow Showers"))];
 const evaluate=id=>{const r=M.allowed[id];return M.assess({region:r,hours:M.hourRows(periods,r.windSector,NOW),
  alerts:[],lakeTemp:{status:"available"},forecastUpdated:new Date(NOW).toISOString(),now:NOW})};
 const buffalo=evaluate("ny-buffalo"),oswego=evaluate("ny-oswego");
 assert.equal(buffalo.windows[0].overlap_hours,12);
 assert.equal(buffalo.windows[1].overlap_hours,0);
 assert.equal(oswego.windows[0].overlap_hours,0);
 assert.equal(oswego.windows[1].overlap_hours,12);
 assert.equal(oswego.timing_window,"12–24 hours");
 assert.notEqual(oswego.confidence,"high");
});

test("explicit calm forecast is valid evidence, never directional alignment",()=>{
 const gaylord=M.allowed["mi-gaylord"];
 const periods=Array.from({length:12},(_,i)=>({...hour(i,i<2?"W":null),windSpeed:i<2?"5 mph":"0 mph"}));
 const hours=M.hourRows(periods,gaylord.windSector,NOW);
 const evaluate=(rows,updated=NOW)=>M.assess({region:gaylord,hours:rows,alerts:[],lakeTemp:{status:"available"},forecastUpdated:new Date(updated).toISOString(),now:NOW});
 const v=evaluate(hours);
 assert.equal(v.data_ok,true);assert.equal(v.level,"limited");assert.equal(v.confidence,"low");
 assert.equal(v.first_12h.valid_hours,12);assert.equal(v.first_12h.wind_known_hours,2);
 assert.equal(v.first_12h.wind_calm_hours,10);assert.equal(v.first_12h.wind_evidence_hours,12);assert.equal(v.first_12h.wind_unknown_hours,0);
 assert.equal(v.first_12h.wind_aligned_hours,2);assert.equal(v.first_12h.overlap_hours,0);
 for(const h of hours.slice(2)){assert.equal(h.wind_calm,true);assert.equal(h.wind_degrees,null);assert.equal(h.wind_aligned,false);}
 assert.equal(evaluate(hours,NOW-13*3600000).data_ok,false);
 const snow=M.hourRows(periods.map(p=>({...p,windDirection:"W",windSpeed:"0 mph",shortForecast:"Snow Showers"})),gaylord.windSector,NOW);
 const s=evaluate(snow);assert.equal(s.level,"forecast-snow");assert.equal(s.first_12h.overlap_hours,0);assert.equal(s.first_12h.wind_known_hours,0);
 for(const speed of ["0 to 5 mph","5 mph","",null]){
  const rows=M.hourRows(periods.map(p=>({...p,windDirection:null,windSpeed:speed})),gaylord.windSector,NOW);
  assert.equal(evaluate(rows).data_ok,false);assert.equal(evaluate(rows).first_12h.wind_unknown_hours,12);
 }
});


test("strict bearing and decimal zero preserve the current wind evidence contract",()=>{
 for(const dir of [" ",false,true,[],{},"0x10","-1","361"]){const rows=M.hourRows([{...hour(0,dir),windSpeed:"5 mph"}],region.windSector,NOW);assert.equal(rows[0].wind_degrees,null);assert.equal(rows[0].wind_aligned,null);}
 for(const speed of ["0.0 mph"," 0.00 MPH ","0 mph"]){const rows=M.hourRows([{...hour(0,"NW"),windSpeed:speed}],region.windSector,NOW);assert.equal(rows[0].wind_calm,true);assert.equal(rows[0].wind_degrees,null);assert.equal(rows[0].wind_aligned,false);}
 for(const dir of [0,"0","N"]){const rows=M.hourRows([{...hour(0,dir),windSpeed:"5 mph"}],region.windSector,NOW);assert.equal(rows[0].wind_degrees,0);}
});

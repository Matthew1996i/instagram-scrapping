import {test} from 'node:test';
import assert from 'node:assert/strict';
import {locateCountry} from '../src/geography';
test('classifies country from published coordinates, including Alaska and Hawaii',()=>{
  for(const [lat,lon,code] of [[-23.55,-46.63,'BR'],[-15.79,-47.88,'BR'],[40.71,-74.01,'US'],[61.22,-149.90,'US'],[21.31,-157.86,'US'],[17.44,78.46,'IN'],[35.48,51.69,'IR']] as const){
    assert.equal(locateCountry(lat,lon).countryCode,code);
  }
});
test('keeps missing, invalid and conflicting geography unconfirmed',()=>{
  assert.equal(locateCountry(null,null).countryCode,null);
  assert.equal(locateCountry(900,10).countryCode,null);
  assert.equal(locateCountry(0,0).countryCode,null);
  assert.equal(locateCountry(-23.55,-46.63,'IN').countryCode,null);
  assert.deepEqual(locateCountry(null,null,'BR'),{countryCode:'BR',countrySource:'instagram'});
});

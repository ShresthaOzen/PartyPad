'use strict';
// Register games here. Each game module exports:
//   { id, name, icon, desc, controls, min, max, create(ctx) }
// See README.md ("Adding your own game").
module.exports = [
  require('./sumo'),
  require('./football'),
  require('./kart'),
  require('./fighter'),
  require('./tanks'),
  require('./bombs'),
  require('./paint'),
  require('./potato'),
  require('./hockey'),
  require('./tower'),
  require('./snake'),
  require('./quiz'),
  require('./tap'),
];

'use strict';

module.exports = (...args) => console.log(new Date().toISOString().slice(11, 19), ...args);

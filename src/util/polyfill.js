// Chrome 110 array methods used by Vuetify at start up (createVuetify calls
// toSorted); without them the popup and options page stay blank on Chrome 109,
// the last version for Windows 7 and 8.1
var methods = {
  toSorted(compare) {
    return Array.from(this).sort(compare);
  },
  toReversed() {
    return Array.from(this).reverse();
  },
  toSpliced(...args) {
    var copy = Array.from(this);
    copy.splice(...args);
    return copy;
  },
  with(index, value) {
    var copy = Array.from(this);
    var i = index < 0 ? copy.length + index : index;
    if (i < 0 || i >= copy.length) throw new RangeError("Invalid index");
    copy[i] = value;
    return copy;
  },
};
for (var [name, fn] of Object.entries(methods)) {
  if (!Array.prototype[name]) {
    Object.defineProperty(Array.prototype, name, { value: fn, writable: true, configurable: true });
  }
}

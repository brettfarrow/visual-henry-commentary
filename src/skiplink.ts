// Points the "Text version" link at the verse open on the map (the map keeps it
// in the hash as #JHN.1.1), so keyboard users land on the same passage.
const link = document.querySelector<HTMLAnchorElement>("a.skip-text");
if (link) {
  const update = () => {
    const m = location.hash.match(/^#([1-3]?[A-Z]{2,3})[.-](\d+)[.-](\d+)$/i);
    link.href = m ? `./read.html#/study/${m[1].toUpperCase()}.${m[2]}.${m[3]}` : "./read.html";
  };
  link.addEventListener("focus", update);
  link.addEventListener("pointerdown", update);
  update();
}

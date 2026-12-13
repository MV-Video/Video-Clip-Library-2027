// Kiosk content. Edit names, images and categories here.
// Each payload needs a unique "id"; each category needs an id unique within its payload.
// Images live in the images/ folder (SVG, PNG or JPG all work).
window.KIOSK_CONFIG = {
  title: "Demo Video Library",
  payloads: [
    { id: "p1", name: "Payload Alpha",   image: "images/payload-1.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "install", name: "Installation" }, { id: "ops", name: "Operations" }] },
    { id: "p2", name: "Payload Bravo",   image: "images/payload-2.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "features", name: "Key Features" }] },
    { id: "p3", name: "Payload Charlie", image: "images/payload-3.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "field", name: "Field Use" }, { id: "maint", name: "Maintenance" }] },
    { id: "p4", name: "Payload Delta",   image: "images/payload-4.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "specs", name: "Specifications" }] },
    { id: "p5", name: "Payload Echo",    image: "images/payload-5.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "missions", name: "Missions" }] },
    { id: "p6", name: "Payload Foxtrot", image: "images/payload-6.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "demo", name: "Live Demo" }] }
  ]
};

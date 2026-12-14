// Kiosk content. Edit names, images and categories here.
// Each payload needs a unique "id"; each category needs an id unique within its payload.
// Images live in the images/ folder (SVG, PNG or JPG all work).
window.KIOSK_CONFIG = {
  title: "Capabilities",
  // Sections of the Home screen, in order. The bottom menu shows Home plus one button per section,
  // and each button slides the Home row to that section. Give each payload a "section" id below.
  // A payload with direct: true skips its category menu: tapping it plays its first video right away.
  // "description" is the short line under the payload's name on Home. It can also be changed in Settings (gear button),
  // which saves the change on that iPad only.
  sections: [
    { id: "sr",      name: "S&R" },
    { id: "medical", name: "Medical" },
    { id: "kinetic", name: "Kinetic" },
    { id: "platform", name: "Platform Overview" }
  ],
  payloads: [
    { id: "p1", name: "Payload Alpha", description: "Placeholder: one-line summary of Payload Alpha.",
      section: "sr", image: "images/payload-1.svg", direct: true,
      categories: [{ id: "overview", name: "Overview" }, { id: "install", name: "Installation" }, { id: "ops", name: "Operations" }] },
    { id: "p2", name: "Payload Bravo", description: "Placeholder: one-line summary of Payload Bravo.",
      section: "sr", image: "images/payload-2.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "features", name: "Key Features" }] },
    { id: "p3", name: "Payload Charlie", description: "Placeholder: one-line summary of Payload Charlie.",
      section: "medical", image: "images/payload-3.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "field", name: "Field Use" }, { id: "maint", name: "Maintenance" }] },
    { id: "p4", name: "Payload Delta", description: "Placeholder: one-line summary of Payload Delta.",
      section: "medical", image: "images/payload-4.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "specs", name: "Specifications" }] },
    { id: "p5", name: "Payload Echo", description: "Placeholder: one-line summary of Payload Echo.",
         section: "kinetic", image: "images/payload-5.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "missions", name: "Missions" }] },
    { id: "p6", name: "Payload Foxtrot", description: "Placeholder: one-line summary of Payload Foxtrot.",
      section: "kinetic", image: "images/payload-6.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "demo", name: "Live Demo" }] }
  ]
};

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
    { id: "p1", name: "Payload Alpha", description: "",
      section: "sr", image: "images/payload-1.svg", direct: true,
      categories: [{ id: "overview", name: "Overview" }, { id: "install", name: "Installation" }, { id: "ops", name: "Operations" }] },
    { id: "p2", name: "Payload Bravo", description: "",
      section: "sr", image: "images/payload-2.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "features", name: "Key Features" }] },
    // A payload with no image shows a plain mid-gray picture until an image is set here.
    { id: "p7", name: "Payload Golf", description: "",
      section: "sr", image: "",
      categories: [{ id: "overview", name: "Overview" }] },
    { id: "p3", name: "Payload Charlie", description: "",
      section: "medical", image: "images/payload-3.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "field", name: "Field Use" }, { id: "maint", name: "Maintenance" }] },
    { id: "p4", name: "Payload Delta", description: "",
      section: "medical", image: "images/payload-4.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "specs", name: "Specifications" }] },
    { id: "p8", name: "Payload Hotel", description: "",
      section: "medical", image: "",
      categories: [{ id: "overview", name: "Overview" }] },
    { id: "p5", name: "Payload Echo", description: "",
      section: "kinetic", image: "images/payload-5.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "missions", name: "Missions" }] },
    { id: "p6", name: "Payload Foxtrot", description: "",
      section: "kinetic", image: "images/payload-6.svg",
      categories: [{ id: "overview", name: "Overview" }, { id: "demo", name: "Live Demo" }] },
    { id: "p9", name: "Payload India", description: "",
      section: "kinetic", image: "",
      categories: [{ id: "overview", name: "Overview" }] },
    // inline: true shows this payload's videos (and empty slots up to three) right on Home, with no card to tap first.
    { id: "platform", name: "Platform Overview", description: "",
      section: "platform", image: "images/payload-1.svg", direct: true, inline: true,
      categories: [{ id: "overview", name: "Overview" }] }
  ]
};

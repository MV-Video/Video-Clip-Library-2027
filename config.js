// Kiosk content. Edit names and categories here.
// Each payload needs a unique "id"; each category needs an id unique within its payload.
// Every object on Home is numbered 1, 2, 3... in order and shows a plain gray picture (square-in-a-circle icon, with a +
// while it can take a video) until a video is uploaded; then it shows that video's thumbnail.
window.KIOSK_CONFIG = {
  title: "Capabilities",
  // Sections of the Home screen, in order. The bottom menu shows Home plus one button per section,
  // and each button slides the Home row to that section. Give each payload a "section" id below.
  // Every object on Home is one video: tapping it plays that video, or (unlocked, when empty) opens a new video entry.
  // "description" is the short line under the payload's name on Home. It can also be changed in Settings (gear button),
  // which saves the change on that iPad only.
  sections: [
    { id: "sr",      name: "S&R" },
    { id: "medical", name: "Medical" },
    { id: "kinetic", name: "Kinetic" },
    { id: "platform", name: "Platform Overview" }
  ],
  payloads: [
    // Objects run Alpha, Bravo, Charlie... in order across Home. Each one holds one video.
    { id: "p1", name: "Payload Alpha", description: "",
      section: "sr", direct: true,
      categories: [{ id: "overview", name: "Overview" }, { id: "install", name: "Installation" }, { id: "ops", name: "Operations" }] },
    { id: "p2", name: "Payload Bravo", description: "",
      section: "sr", direct: true,
      categories: [{ id: "overview", name: "Overview" }, { id: "features", name: "Key Features" }] },
    { id: "p3", name: "Payload Charlie", description: "",
      section: "sr", direct: true,
      categories: [{ id: "overview", name: "Overview" }, { id: "field", name: "Field Use" }, { id: "maint", name: "Maintenance" }] },
    { id: "p4", name: "Payload Delta", description: "",
      section: "medical", direct: true,
      categories: [{ id: "overview", name: "Overview" }, { id: "specs", name: "Specifications" }] },
    { id: "p5", name: "Payload Echo", description: "",
      section: "medical", direct: true,
      categories: [{ id: "overview", name: "Overview" }, { id: "missions", name: "Missions" }] },
    { id: "p6", name: "Payload Foxtrot", description: "",
      section: "medical", direct: true,
      categories: [{ id: "overview", name: "Overview" }, { id: "demo", name: "Live Demo" }] },
    { id: "p7", name: "Payload Golf", description: "",
      section: "kinetic", direct: true,
      categories: [{ id: "overview", name: "Overview" }] },
    { id: "p8", name: "Payload Hotel", description: "",
      section: "kinetic", direct: true,
      categories: [{ id: "overview", name: "Overview" }] },
    { id: "p9", name: "Payload India", description: "",
      section: "kinetic", direct: true,
      categories: [{ id: "overview", name: "Overview" }] },
    // inline: true shows this payload's videos (and empty slots up to three) right on Home, each looking like every other object.
    { id: "platform", name: "Platform Overview", description: "",
      section: "platform", direct: true, inline: true,
      categories: [{ id: "overview", name: "Overview" }] }
  ]
};

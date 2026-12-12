import { LANDING_TITLE } from "../special-route-metadata";
import { useEffect } from "react";
import { ArrowRight, Heart, LockKeyhole } from "lucide-react";
import { GuideFigure, KnowledgeBaseContents, PrivateLink, ResponsiveImage } from "./LandingShowcase";
import { DianaBrand, EducationTexture } from "./LandingBrands";
import { PublicHeader } from "./PublicChrome";
import { oncobaseUrl } from "../site-links";
import { images } from "../assets/images";
import "./marketing-styles";

const sections = [
  ["story", "Our story"],
  ["education", "Education"],
  ["inside", "What’s inside"],
] as const;

function Hero() {
  return (
    <section className="lp-hero" aria-labelledby="landing-title">
      <div className="lp-container village-intro">
        <div>
          <h1 className="village-display" id="landing-title">
            It takes <span>a village.</span>
          </h1>
          <p className="lp-hero-description">
            When my wife Diana was diagnosed with triple-negative breast cancer, we had a lot to learn. We
            made illustrated guides to explain what we were learning and a private place to share her records
            with the people helping us.
          </p>
          <div className="lp-hero-actions">
            <a className="lp-button" href="/education">
              Explore what we’ve learned <ArrowRight size={16} />
            </a>
            <a className="lp-text-link" href="/sign-in">
              <LockKeyhole size={15} /> Sign in to Diana’s knowledge base
            </a>
          </div>
        </div>
        <ResponsiveImage
          image={images["sign-in-cartoon"]}
          sizes="(max-width: 760px) 260px, 480px"
          fetchPriority="high"
          alt="Illustrated cells working together to read, take notes and ask questions"
        />
      </div>
    </section>
  );
}

function Story() {
  return (
    <section className="lp-story" id="story" aria-labelledby="story-title">
      <div className="lp-container lp-story-inner">
        <div>
          <span className="lp-story-icon">
            <Heart size={22} strokeWidth={1.6} />
          </span>
          <h2 id="story-title">My wife was diagnosed. I needed a place to start.</h2>
          <p className="lp-story-signature">Jason · Diana’s husband</p>
        </div>
        <div className="lp-story-copy">
          <p>
            In April, I went into founder mode for my wife’s cancer care. I wanted to follow every useful
            lead.
          </p>
          <p>
            Along the way, I joined a hundred phone calls, gathered thousands of published papers, and
            sequenced her tumor to look for treatments matched to it.
          </p>
          <p>
            I built this knowledge base to keep the reports, notes, and research in one place, and to let the
            people helping us read and discuss them together.
          </p>
          <p className="lp-story-hope">
            <span className="lp-status-dot" /> Today, we’re cautiously optimistic.
          </p>
        </div>
      </div>
    </section>
  );
}

function Inside() {
  return (
    <section className="lp-section lp-container" id="inside" aria-labelledby="inside-title">
      <div className="lp-section-heading">
        <h2 id="inside-title">What’s inside the knowledge base.</h2>
        <p>Anyone can read the educational guides. The lock marks pages shared only with invited readers.</p>
      </div>

      <article className="lp-feature lp-feature-wide">
        <div className="lp-feature-copy">
          <h3>Every report, paper, and conversation.</h3>
          <p>
            Diagnostics, call transcripts, emails, papers, and clinical trials live in one searchable
            knowledge base, with links back to the original sources. Family, doctors, and researchers can
            comment and chat right beside the page.
          </p>
          <PrivateLink className="lp-text-link" path="/">
            <LockKeyhole size={15} /> Sign in to open the knowledge base
          </PrivateLink>
        </div>
        <KnowledgeBaseContents />
      </article>
    </section>
  );
}

function Platform() {
  return (
    <section className="lp-story" id="platform" aria-labelledby="platform-title">
      <div className="lp-container lp-story-inner">
        <h2 id="platform-title">We built a tool to help us through this.</h2>
        <div className="lp-story-copy">
          <p>
            We call it Oncobase. We’ve made the software free and open source so other families can build a
            knowledge base of their own. Diana’s private records stay private.
          </p>
          <a className="lp-text-link" href={oncobaseUrl("/")}>
            Learn about Oncobase <ArrowRight size={15} />
          </a>
        </div>
      </div>
    </section>
  );
}

/** Cartoons from the public guides. The first two lead; the rest follow. Each links to the page it comes from. */
const educationGuides = [
  {
    image: images["immune-recognition"],
    alt: "Cartoon of protein fragments displayed on HLA and recognized by a T cell",
    title: "How the immune system sees a cell",
    path: "/education/oncology-101/index",
    description: "Cells show T cells what they’re making. From Oncology 101.",
  },
  {
    image: images["cell-therapy-family"],
    alt: "Cartoon comparing peptide-HLA, surface-antigen, and innate-like cell therapy families",
    title: "Cellular therapies",
    path: "/education/cellular-therapies/index",
    description: "Meet the families of immune cell therapy.",
  },
  {
    image: images["omics-layers"],
    alt: "Cartoon comparing DNA to a blueprint, RNA to the pages being read, protein to the building, and metabolites to fuel and waste",
    title: "A tumor, read like a blueprint",
    path: "/education/reading-a-tumor/omics-and-multi-omics",
    description: "DNA is the plan, RNA the page being read, protein the building.",
  },
  {
    image: images["ctdna-mailroom"],
    alt: "Cartoon comparing a mailroom full of letters to a blood sample where tumor DNA is a tiny fraction of the DNA",
    title: "Finding tumor DNA in the blood",
    path: "/education/molecular-profiling/06-ctdna-and-mrd",
    description: "A mailroom analogy for a signal as small as one in 10,000.",
  },
  {
    image: images["parp-synthetic-lethality"],
    alt: "Cartoon in four panels showing how blocking PARP kills a cell only when its other DNA repair route is broken",
    title: "Synthetic lethality, in four steps",
    path: "/education/molecular-profiling/hrd-parp-and-dianas-biology",
    description: "Why a PARP inhibitor hits cells with broken DNA repair.",
  },
];

function Education() {
  return (
    <section className="lp-education" id="education" aria-labelledby="education-title">
      <EducationTexture />
      <div className="lp-section lp-section-end lp-container">
        <div className="lp-section-heading">
          <h2 id="education-title">
            What does that term mean? <span>Start with a cartoon.</span>
          </h2>
          <p>
            A few of the cartoons we’ve been learning from. Open one to read the guide behind it, or browse
            the rest. Anyone can read them, no password needed.
          </p>
          <a className="lp-text-link" href="/education">
            Browse educational content <ArrowRight size={16} />
          </a>
        </div>
        <div className="lp-guides" role="group" aria-label="Educational cartoons">
          {educationGuides.map((guide, index) => (
            <GuideFigure key={guide.path} lead={index < 2} {...guide} />
          ))}
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="lp-footer-shell">
      <div className="lp-footer lp-container">
        <a className="lp-brand" href="/" aria-label="Diana TNBC home">
          <DianaBrand />
        </a>
        <div className="lp-footer-note">
          <p>Shared for education, not medical advice.</p>
          <a href="/education">Education</a>
          <a href="/terms-and-conditions">Terms & conditions</a>
        </div>
      </div>
    </footer>
  );
}

export function LandingPage() {
  useEffect(() => {
    document.title = LANDING_TITLE;
  }, []);

  return (
    <div className="landing-page village" data-test-id="login-page">
      <a className="lp-skip-link" href="#landing-main">
        Skip to content
      </a>
      <PublicHeader action="sign-in" brand="diana" items={sections} navLabel="Page sections" />
      <main id="landing-main">
        <Hero />
        <Story />
        <Education />
        <Inside />
        <Platform />
      </main>
      <Footer />
    </div>
  );
}

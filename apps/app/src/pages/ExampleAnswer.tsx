import { FileText, MessageSquare } from "lucide-react";

/** A self-contained, fictional example. No patient data or model requests. */
export function ExampleAnswer() {
  return (
    <section className="ob-answer" aria-label="Example of an answer with a source">
      <div>
        <MessageSquare size={16} /> Sample question
      </div>
      <h2>What should we bring to the next visit?</h2>
      <p>
        The clinic asked for the original scan images and a list of questions. The written report is already
        on file.
      </p>
      <details>
        <summary>
          <FileText size={17} /> Read the source <span>Visit notes · May 6</span>
        </summary>
        <blockquote>
          “We have the report. Please bring the images on a disc and write down any questions you’d like to go
          over together.”
        </blockquote>
      </details>
    </section>
  );
}

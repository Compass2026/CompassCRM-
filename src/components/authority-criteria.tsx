const labels = {
  rights: "Source, likeness and media rights confirmed",
  accuracy: "Claims and service details checked against evidence",
  clarity: "Clear, proofread copy in the brand’s voice",
  local: "Market and search intent fit this destination",
  action: "Clear next step with the correct contact or link",
};

export function readCriteria(form?: FormData) {
  return Object.fromEntries(Object.keys(labels).map(key => [key, form?.get(key) === "on"]));
}

export function Criteria() {
  return (
    <fieldset className="space-y-2 rounded border p-3">
      <legend className="px-1 font-medium">Review criteria</legend>
      <p className="text-sm">Automated checks must pass. Rights and accuracy are required. A different teammate approves the result.</p>
      {Object.entries(labels).map(([key,label]) => (
        <label key={key} className="flex items-start gap-2 text-sm">
          <input type="checkbox" name={key} className="mt-1" />{label}
        </label>
      ))}
    </fieldset>
  );
}

ProgramScope = Data.define(:program_ids, :program_kind) do
  def covers?(program)
    if program_ids.present? then program_ids.include?(program.id)
    elsif program_kind then program.kind == program_kind
    else true
    end
  end

  def select(programs) = programs.select { covers?(_1) }
end

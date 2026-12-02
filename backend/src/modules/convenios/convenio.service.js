const Convenio = require('./convenio.model.js');

class ConvenioService {
    async create(convenioData) {
        return await Convenio.create(convenioData);
    }

    async findById(convenioId, clinicaId) {
        return await Convenio.findOne({ _id: convenioId, clinicaId });
    }

    async getConveniosByClinica(clinicaId, onlyActive = true) {
        const filter = { clinicaId };
        if (onlyActive) {
            filter.ativo = true;
        }
        return await Convenio.find(filter).sort({ nome: 1 });
    }

    async getAllConveniosByClinica(clinicaId) {
        return await Convenio.find({ clinicaId }).sort({ nome: 1 });
    }

    async findByNomeAndClinica(nome, clinicaId) {
        return await Convenio.findOne({ nome, clinicaId });
    }

    async updateStatus(convenioId, clinicaId, novoStatus) {
        return await Convenio.findOneAndUpdate(
            { _id: convenioId, clinicaId },
            { ativo: novoStatus },
            { returnDocument: 'after' }
        );
    }
}

module.exports = new ConvenioService();
